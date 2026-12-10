import type { DeviceCodePrompt, LocalOAuthStatus, OAuthTokenResult } from "./nativeBridge.ts";
import { getCapacitorNativePlugin, getTauriInvoke, isAndroidNative } from "./nativeBridge.ts";

export interface PendingDeviceAuth {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  deadline: number;
  intervalMs: number;
}

const PENDING_DEVICE_AUTH_KEY = "tessera_pending_device_oauth_v1";

export function loadPendingDeviceAuth(): PendingDeviceAuth | null {
  try {
    const raw = localStorage.getItem(PENDING_DEVICE_AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingDeviceAuth>;
    if (
      parsed.deviceCode &&
      parsed.userCode &&
      parsed.verificationUrl &&
      typeof parsed.deadline === "number" &&
      parsed.deadline > Date.now()
    ) {
      return {
        deviceCode: parsed.deviceCode,
        userCode: parsed.userCode,
        verificationUrl: parsed.verificationUrl,
        deadline: parsed.deadline,
        intervalMs: typeof parsed.intervalMs === "number" ? parsed.intervalMs : 5000
      };
    }
    localStorage.removeItem(PENDING_DEVICE_AUTH_KEY);
  } catch {
    // Ignore
  }
  return null;
}

export function savePendingDeviceAuth(auth: PendingDeviceAuth | null): void {
  try {
    if (!auth) localStorage.removeItem(PENDING_DEVICE_AUTH_KEY);
    else localStorage.setItem(PENDING_DEVICE_AUTH_KEY, JSON.stringify(auth));
  } catch {
    // Ignore
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  const capPlugin = getCapacitorNativePlugin();
  if (capPlugin) {
    try {
      await capPlugin.openExternalUrl({ url });
      return;
    } catch {
      // Fallback below
    }
  }
  const invoke = getTauriInvoke();
  if (invoke && !isAndroidNative()) {
    try {
      await invoke("open_external_url", { url });
      return;
    } catch {
      // Fallback below
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function fetchLocalOAuthStatus(): Promise<LocalOAuthStatus> {
  const invoke = getTauriInvoke();
  if (invoke) {
    try {
      return await invoke<LocalOAuthStatus>("tessera_oauth_google_status");
    } catch {
      return { configured: false, clientId: null, hasRefreshToken: false, email: null };
    }
  }
  const capPlugin = getCapacitorNativePlugin();
  if (capPlugin) {
    try {
      return await capPlugin.oauthGoogleStatus();
    } catch {
      return { configured: false, clientId: null, hasRefreshToken: false, email: null };
    }
  }
  try {
    const res = await fetch("/api/oauth/google/status");
    if (!res.ok) return { configured: false, clientId: null, hasRefreshToken: false, email: null };
    return (await res.json()) as LocalOAuthStatus;
  } catch {
    return { configured: false, clientId: null, hasRefreshToken: false, email: null };
  }
}

export interface OAuthRefreshOutcome {
  token: OAuthTokenResult | null;
  revoked: boolean;
}

export function isTerminalOAuthRefreshError(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes("invalid_grant") || lower.includes("not signed in to google drive");
}

let inFlightRefresh: Promise<OAuthRefreshOutcome> | null = null;

export function refreshLocalOAuthTokenWithStatus(forceRefresh = false): Promise<OAuthRefreshOutcome> {
  if (!forceRefresh && inFlightRefresh) return inFlightRefresh;
  const runRefresh = (async (): Promise<OAuthRefreshOutcome> => {
    const invoke = getTauriInvoke();
    if (invoke) {
      try {
        return {
          token: await invoke<OAuthTokenResult>("tessera_oauth_google_token", { forceRefresh }),
          revoked: false
        };
      } catch (err) {
        return { token: null, revoked: isTerminalOAuthRefreshError(String(err)) };
      }
    }
    const capPlugin = getCapacitorNativePlugin();
    if (capPlugin) {
      try {
        return { token: await capPlugin.oauthGoogleToken(), revoked: false };
      } catch (err) {
        return { token: null, revoked: isTerminalOAuthRefreshError(String(err)) };
      }
    }
    try {
      const res = await fetch("/api/oauth/google/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceRefresh }),
      });
      if (!res.ok) {
        let errMsg = `HTTP ${res.status}`;
        try {
          const payload = (await res.json()) as { error?: string };
          if (payload?.error) errMsg = payload.error;
        } catch {
          // Ignore non-JSON error body
        }
        return { token: null, revoked: res.status === 401 || isTerminalOAuthRefreshError(errMsg) };
      }
      return { token: (await res.json()) as OAuthTokenResult, revoked: false };
    } catch {
      return { token: null, revoked: false };
    }
  })();

  if (forceRefresh) return runRefresh;
  inFlightRefresh = runRefresh.finally(() => {
    inFlightRefresh = null;
  });
  return inFlightRefresh;
}

export async function refreshLocalOAuthToken(): Promise<OAuthTokenResult | null> {
  const res = await refreshLocalOAuthTokenWithStatus();
  return res.token;
}

export async function disconnectLocalOAuth(): Promise<void> {
  const invoke = getTauriInvoke();
  if (invoke) {
    try {
      await invoke("tessera_oauth_google_disconnect");
    } catch {
      // Ignore
    }
    return;
  }
  const capPlugin = getCapacitorNativePlugin();
  if (capPlugin) {
    try {
      await capPlugin.oauthGoogleDisconnect();
    } catch {
      // Ignore
    }
    return;
  }
  try {
    await fetch("/api/oauth/google/disconnect", { method: "POST" });
  } catch {
    // Ignore when static preview is running
  }
}

export async function startDeviceCodeSignIn(): Promise<DeviceCodePrompt> {
  const invoke = getTauriInvoke();
  if (invoke) {
    return invoke<DeviceCodePrompt>("tessera_oauth_google_device_start");
  }
  const capPlugin = getCapacitorNativePlugin();
  if (capPlugin) {
    return capPlugin.oauthGoogleDeviceStart();
  }
  const res = await fetch("/api/oauth/google/device/start", { method: "POST" });
  if (!res.ok) {
    let errMsg = `Could not start Google sign-in (${res.status})`;
    try {
      const errData = (await res.json()) as { error?: string };
      if (errData?.error) errMsg = errData.error;
    } catch {
      // Non-JSON error response
    }
    throw new Error(errMsg);
  }
  const data = (await res.json()) as DeviceCodePrompt & { error?: string };
  if (!data.deviceCode || !data.userCode) {
    throw new Error(data.error || "Could not start Google sign-in");
  }
  return data;
}

export async function pollDeviceCodeToken(
  deviceCode: string
): Promise<{ status: "pending" | "slow_down" | "authorized" | "error"; accessToken?: string; expiresAt?: number; email?: string | null; error?: string }> {
  const invoke = getTauriInvoke();
  if (invoke) {
    return invoke("tessera_oauth_google_device_poll", { deviceCode });
  }
  const capPlugin = getCapacitorNativePlugin();
  if (capPlugin) {
    return capPlugin.oauthGoogleDevicePoll({ deviceCode });
  }
  const res = await fetch("/api/oauth/google/device/poll", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceCode })
  });
  if (!res.ok) {
    try {
      const errData = (await res.json()) as { error?: string };
      return { status: "error", error: errData?.error || `Poll failed (${res.status})` };
    } catch {
      return { status: "error", error: `Poll failed (${res.status})` };
    }
  }
  return (await res.json()) as {
    status: "pending" | "slow_down" | "authorized" | "error";
    accessToken?: string;
    expiresAt?: number;
    email?: string | null;
    error?: string;
  };
}
