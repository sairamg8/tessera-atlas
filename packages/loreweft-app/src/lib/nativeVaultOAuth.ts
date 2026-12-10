import { invoke } from "@tauri-apps/api/core";
import { openAndroidExternalUrl } from "./nativeVaultAndroid.ts";
import { isAndroidTauriRuntime, isDesktopRuntime } from "./nativeVaultCore.ts";

export interface GoogleOAuthStatusDto {
  configured: boolean;
  connected: boolean;
  supportsLoopbackPkce?: boolean;
  configSource: string | null;
  clientIdHint: string | null;
  expiresAtMs: number | null;
  email?: string | null;
}

function hintClientId(cid: string | null | undefined): string | null {
  if (!cid) return null;
  if (cid.length <= 18) return cid;
  return `${cid.slice(0, 10)}…${cid.slice(-8)}`;
}

export async function getWebGoogleOAuthStatus(): Promise<GoogleOAuthStatusDto | null> {
  if (typeof fetch !== "function") return null;
  try {
    const res = await fetch("/api/oauth/google/status");
    const ctype = res.headers.get("content-type") ?? "";
    if (!res.ok || !ctype.includes("application/json")) return null;
    const data = (await res.json()) as {
      configured?: boolean;
      clientId?: string | null;
      hasRefreshToken?: boolean;
      email?: string | null;
    };
    if (typeof data.configured !== "boolean") return null;
    return {
      configured: data.configured,
      connected: Boolean(data.hasRefreshToken),
      supportsLoopbackPkce: false,
      configSource: data.configured ? "Local Server OAuth" : null,
      clientIdHint: hintClientId(data.clientId),
      expiresAtMs: null,
      email: data.email ?? null,
    };
  } catch {
    return null;
  }
}

export async function getDesktopGoogleOAuthStatus(): Promise<GoogleOAuthStatusDto> {
  return invoke<GoogleOAuthStatusDto>("oauth_google_status");
}

export async function saveDesktopGoogleOAuthConfig(
  clientId: string,
  clientSecret: string
): Promise<void> {
  await invoke("oauth_google_save_config", { clientId, clientSecret });
}

export async function signInDesktopGoogleDrive(): Promise<string> {
  return invoke<string>("oauth_google_sign_in");
}

export async function getDesktopGoogleAccessToken(forceRefresh = false): Promise<string> {
  if (isDesktopRuntime()) {
    return invoke<string>("oauth_google_access_token", { forceRefresh });
  }
  const res = await fetch("/api/oauth/google/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ forceRefresh }),
  });
  const data = (await res.json().catch(() => ({}))) as { accessToken?: string; error?: string };
  if (!res.ok || !data.accessToken) {
    throw new Error(data.error || `Could not refresh Google token (${res.status})`);
  }
  return data.accessToken;
}

export async function disconnectDesktopGoogleDrive(): Promise<void> {
  if (isDesktopRuntime()) {
    await invoke("oauth_google_disconnect");
    return;
  }
  await fetch("/api/oauth/google/disconnect", { method: "POST" });
}

export interface DeviceFlowStartDto {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

export interface DeviceFlowPollDto {
  status: "pending" | "slow_down" | "authorized" | "error";
  accessToken: string | null;
  error: string | null;
}

export async function startDeviceGoogleSignIn(): Promise<DeviceFlowStartDto> {
  if (isDesktopRuntime()) {
    return invoke<DeviceFlowStartDto>("oauth_google_device_start");
  }
  const res = await fetch("/api/oauth/google/device/start", { method: "POST" });
  const data = (await res.json().catch(() => ({}))) as Partial<DeviceFlowStartDto> & { error?: string };
  if (!res.ok || !data.deviceCode || !data.userCode || !data.verificationUrl) {
    throw new Error(data.error || `Could not start Google sign-in (${res.status})`);
  }
  return {
    deviceCode: data.deviceCode,
    userCode: data.userCode,
    verificationUrl: data.verificationUrl,
    expiresIn: data.expiresIn ?? 1800,
    interval: data.interval ?? 5,
  };
}

export async function pollDeviceGoogleSignIn(deviceCode: string): Promise<DeviceFlowPollDto> {
  if (isDesktopRuntime()) {
    return invoke<DeviceFlowPollDto>("oauth_google_device_poll", { deviceCode });
  }
  const res = await fetch("/api/oauth/google/device/poll", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceCode }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<DeviceFlowPollDto> & { error?: string };
  if (!res.ok) {
    return {
      status: "error",
      accessToken: null,
      error: data.error || `Poll failed (${res.status})`,
    };
  }
  return {
    status: data.status ?? "error",
    accessToken: data.accessToken ?? null,
    error: data.error ?? null,
  };
}

export async function openOAuthExternalUrl(url: string): Promise<void> {
  if (isAndroidTauriRuntime()) {
    openAndroidExternalUrl(url);
    return;
  }
  if (isDesktopRuntime()) {
    try {
      await invoke("open_external_url", { url });
      return;
    } catch {
      // Fallback to window.open below
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
