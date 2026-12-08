import { invoke } from "@tauri-apps/api/core";

export interface GoogleOAuthStatusDto {
  configured: boolean;
  connected: boolean;
  configSource: string | null;
  clientIdHint: string | null;
  expiresAtMs: number | null;
  email?: string | null;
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
  return invoke<string>("oauth_google_access_token", { forceRefresh });
}

export async function disconnectDesktopGoogleDrive(): Promise<void> {
  await invoke("oauth_google_disconnect");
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
  return invoke<DeviceFlowStartDto>("oauth_google_device_start");
}

export async function pollDeviceGoogleSignIn(deviceCode: string): Promise<DeviceFlowPollDto> {
  return invoke<DeviceFlowPollDto>("oauth_google_device_poll", { deviceCode });
}
