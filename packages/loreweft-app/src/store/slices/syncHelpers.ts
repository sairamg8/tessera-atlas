import { atlasBus, atlasSyncCoordinator } from "@atlas/shared";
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
  if (!atlasSyncCoordinator.getTelemetry().reachability.online) return false;
  return true;
}

export function cancelAutoPushTimer(): void {
  if (autoPushTimer) {
    clearTimeout(autoPushTimer);
    autoPushTimer = null;
  }
}

export function scheduleAutoPush(get: VaultGet, delayMs = 1500): void {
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
  while (syncInFlight) {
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

async function fetchWebServerAccessToken(forceRefresh = false): Promise<string | null> {
  if (typeof fetch !== "function" || typeof window === "undefined") return null;
  try {
    const res = await fetch("/api/oauth/google/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ forceRefresh }),
    });
    if (res.status === 401 || res.status === 400) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      const errMsg = String(body?.error ?? "").toLowerCase();
      if (
        res.status === 401 ||
        errMsg.includes("invalid_grant") ||
        errMsg.includes("not signed in")
      ) {
        throw new Error(`Google Drive auth revoked: ${body?.error || res.status}`);
      }
      return null;
    }
    if (!res.ok) return null;
    const data = (await res.json()) as { accessToken?: string };
    return data.accessToken?.trim() || null;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Google Drive auth revoked:")) {
      throw err;
    }
    return null;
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
    const existing = get().gdriveAccessToken.trim();
    if (!forceRefresh && existing) {
      return existing;
    }
    const webToken = await fetchWebServerAccessToken(forceRefresh);
    if (webToken) {
      set({ gdriveAccessToken: webToken });
      return webToken;
    }
    return forceRefresh ? "" : existing;
  };

  const handleTerminalRevocation = (err: unknown) => {
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    if (
      msg.includes("invalid_grant") ||
      msg.includes("not signed in") ||
      msg.includes("auth revoked") ||
      msg.includes("session expired")
    ) {
      set((s) => ({
        gdriveAccessToken: "",
        sync: {
          ...s.sync,
          googleConnected: false,
          status: s.sync.offline ? "offline" : "local",
        },
      }));
      atlasBus.emit("oauth-changed", { source: "loreweft", connected: false });
    }
  };

  let tk: string;
  try {
    tk = await fetchFreshToken(false);
  } catch (err) {
    handleTerminalRevocation(err);
    throw err;
  }
  if (!tk) {
    throw new Error(
      isDesktopRuntime()
        ? "Sign in with Google Drive first."
        : "Sign in with Google Drive or provide a Google Drive OAuth token."
    );
  }
  try {
    return await fn(tk);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/\(401\)/.test(msg)) {
      try {
        tk = await fetchFreshToken(true);
      } catch (refreshErr) {
        handleTerminalRevocation(refreshErr);
        throw refreshErr;
      }
      if (!tk) {
        handleTerminalRevocation(err);
        throw err;
      }
      return await fn(tk);
    }
    throw err;
  }
}
