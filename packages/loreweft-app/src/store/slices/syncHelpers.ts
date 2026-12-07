import { getDesktopGoogleAccessToken, isDesktopRuntime } from "../../lib/nativeVault.ts";
import type { SyncState } from "../../types/vault.ts";
import type { VaultGet, VaultSet } from "../vaultTypes.ts";

let lastPushedPassphraseValue: string | null = null;
let autoPushTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight: Promise<unknown> | null = null;
let autoPushQueued = false;
export const lastRemoteModifiedByWs = new Map<string, string>();
export const lastSyncCheckByWs = new Map<string, number>();

export function getLastPushedPassphraseValue(): string | null {
  return lastPushedPassphraseValue;
}

export function setLastPushedPassphraseValue(val: string | null): void {
  lastPushedPassphraseValue = val;
}

export function clearAutoPushQueued(): void {
  autoPushQueued = false;
}

export function canAutoSync(s: {
  autoSyncEnabled: boolean;
  gdriveAccessToken: string;
  vaultPassphrase: string;
  sync: SyncState;
}): boolean {
  if (!s.autoSyncEnabled || s.sync.offline || s.sync.passphraseRequired) return false;
  if (!(s.sync.googleConnected || s.gdriveAccessToken.trim().length > 10)) return false;
  const passLen = s.vaultPassphrase.trim().length;
  if (passLen > 0 && passLen < 6) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  return true;
}

export function cancelAutoPushTimer(): void {
  if (autoPushTimer) {
    clearTimeout(autoPushTimer);
    autoPushTimer = null;
  }
}

export function scheduleAutoPush(get: VaultGet, delayMs = 3000): void {
  cancelAutoPushTimer();
  const st = get();
  if (!canAutoSync(st)) return;
  autoPushTimer = setTimeout(() => {
    autoPushTimer = null;
    const latest = get();
    if (latest.sync.pendingDeltas > 0 && canAutoSync(latest)) {
      void latest.syncWithGoogleDrive("auto");
    }
  }, delayMs);
}

export async function runSerializedSync<
  T extends { ok: boolean; message: string; skipped?: boolean }
>(mode: "auto" | "manual", get: VaultGet, task: () => Promise<T>): Promise<T> {
  if (syncInFlight) {
    if (mode === "auto") {
      autoPushQueued = true;
      return {
        ok: true,
        message: "Sync already in progress.",
        skipped: true,
      } as T;
    }
    try {
      await syncInFlight;
    } catch {
      // Ignore prior error and continue with manual sync
    }
  }

  const p = task();
  syncInFlight = p;
  try {
    return await p;
  } finally {
    if (syncInFlight === p) {
      syncInFlight = null;
    }
    if (autoPushQueued) {
      autoPushQueued = false;
      const latest = get();
      if (latest.sync.pendingDeltas > 0 && canAutoSync(latest)) {
        scheduleAutoPush(get, 1200);
      }
    }
  }
}

export async function runDriveOpWithRefresh<T>(
  set: VaultSet,
  get: VaultGet,
  fn: (tk: string) => Promise<T>
): Promise<T> {
  const fetchFreshToken = async (forceRefresh = false): Promise<string> => {
    if (isDesktopRuntime()) {
      const fresh = await getDesktopGoogleAccessToken(forceRefresh);
      set({ gdriveAccessToken: fresh });
      return fresh;
    }
    return get().gdriveAccessToken.trim();
  };

  let tk = await fetchFreshToken(false);
  if (!tk) {
    throw new Error(
      isDesktopRuntime()
        ? "Sign in with Google Drive first."
        : "Provide a Google Drive OAuth token."
    );
  }
  try {
    return await fn(tk);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (isDesktopRuntime() && /\(401\)/.test(msg)) {
      tk = await fetchFreshToken(true);
      return await fn(tk);
    }
    throw err;
  }
}
