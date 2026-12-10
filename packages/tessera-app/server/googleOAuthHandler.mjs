import {
  DEVICE_SCOPES,
  clearStoredTokens,
  loadOAuthCredentials,
  loadStoredTokens,
  readJsonBody,
  saveStoredTokens,
  sendJson,
} from "./googleOAuthStore.mjs";

let refreshInFlight = null;

/**
 * Single-flight refresh: concurrent callers (Action + Knowledge tabs) share one Google request.
 * Google 5xx / network errors return 503 and keep the refresh token; only invalid_grant clears it.
 */
function refreshAccessTokenShared(creds, saved) {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const tokenRes = await fetch(creds.tokenUri, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          refresh_token: saved.refresh_token,
          grant_type: "refresh_token"
        })
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (tokenRes.ok && tokenData.access_token) {
        return {
          status: 200,
          body: {
            accessToken: tokenData.access_token,
            expiresAt: Date.now() + (tokenData.expires_in ?? 3600) * 1000,
            email: saved.email
          }
        };
      }
      if (tokenRes.status >= 500) {
        return { status: 503, body: { error: "Google token service unavailable", retryable: true } };
      }
      if (tokenData.error === "invalid_grant") clearStoredTokens();
      return { status: 401, body: { error: tokenData.error || "Token refresh failed" } };
    } catch (err) {
      return {
        status: 503,
        body: { error: err instanceof Error ? err.message : "Refresh failed", retryable: true }
      };
    }
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/**
 * Handles `/api/oauth/google/*` routes using local `~/.config/tessera-flow/google_oauth.json`
 * so `client_secret` never enters browser bundles. Returns true if handled.
 */
export async function handleGoogleOAuthRequest(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  if (!url.pathname.startsWith("/api/oauth/google")) {
    return false;
  }

  const creds = loadOAuthCredentials();

  if (url.pathname === "/api/oauth/google/status" && req.method === "GET") {
    const saved = loadStoredTokens();
    sendJson(res, 200, {
      configured: Boolean(creds),
      clientId: creds?.clientId ?? null,
      hasRefreshToken: Boolean(saved?.refresh_token),
      email: saved?.email ?? null
    });
    return true;
  }

  if (url.pathname === "/api/oauth/google/disconnect" && req.method === "POST") {
    clearStoredTokens();
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (url.pathname === "/api/oauth/google/device/start" && req.method === "POST") {
    if (!creds) {
      sendJson(res, 400, { error: "Google OAuth JSON not found at ~/.config/tessera-flow/google_oauth.json" });
      return true;
    }
    try {
      const devRes = await fetch("https://oauth2.googleapis.com/device/code", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: creds.clientId,
          scope: DEVICE_SCOPES
        })
      });
      const data = await devRes.json();
      if (!devRes.ok || !data.device_code || !data.user_code) {
        sendJson(res, devRes.status || 400, {
          error: data.error_description || data.error || "Failed to start Google sign-in"
        });
        return true;
      }
      sendJson(res, 200, {
        deviceCode: data.device_code,
        userCode: data.user_code,
        verificationUrl: data.verification_url || "https://www.google.com/device",
        expiresIn: data.expires_in ?? 1800,
        interval: data.interval ?? 5
      });
      return true;
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Failed to reach Google OAuth" });
      return true;
    }
  }

  if (url.pathname === "/api/oauth/google/device/poll" && req.method === "POST") {
    if (!creds) {
      sendJson(res, 400, { status: "error", error: "OAuth credentials missing" });
      return true;
    }
    const body = await readJsonBody(req);
    const deviceCode = typeof body.deviceCode === "string" ? body.deviceCode : "";
    if (!deviceCode) {
      sendJson(res, 400, { status: "error", error: "Missing deviceCode" });
      return true;
    }

    try {
      const tokenRes = await fetch(creds.tokenUri, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          device_code: deviceCode,
          grant_type: "urn:ietf:params:oauth:grant-type:device_code"
        })
      });
      const tokenData = await tokenRes.json();

      if (!tokenRes.ok || !tokenData.access_token) {
        if (tokenData.error === "authorization_pending") {
          sendJson(res, 200, { status: "pending" });
          return true;
        }
        if (tokenData.error === "slow_down") {
          sendJson(res, 200, { status: "slow_down" });
          return true;
        }
        sendJson(res, 200, {
          status: "error",
          error: tokenData.error_description || tokenData.error || "Sign-in failed"
        });
        return true;
      }

      let email = null;
      try {
        const uiRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
          headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });
        if (uiRes.ok) {
          const ui = await uiRes.json();
          email = ui.email ?? null;
        }
      } catch {
        // Optional email lookup
      }

      const existing = loadStoredTokens();
      const refreshToken = tokenData.refresh_token || existing?.refresh_token;
      if (refreshToken) {
        saveStoredTokens({
          refresh_token: refreshToken,
          email: email ?? existing?.email ?? null,
          updatedAt: Date.now()
        });
      }

      sendJson(res, 200, {
        status: "authorized",
        accessToken: tokenData.access_token,
        expiresAt: Date.now() + (tokenData.expires_in ?? 3600) * 1000,
        email: email ?? existing?.email ?? null
      });
      return true;
    } catch (err) {
      sendJson(res, 500, {
        status: "error",
        error: err instanceof Error ? err.message : "Poll request failed"
      });
      return true;
    }
  }

  if (url.pathname === "/api/oauth/google/token" && req.method === "POST") {
    const saved = loadStoredTokens();
    if (!creds || !saved?.refresh_token) {
      sendJson(res, 401, { error: "Not signed in to Google Drive" });
      return true;
    }
    const result = await refreshAccessTokenShared(creds, saved);
    sendJson(res, result.status, result.body);
    return true;
  }

  sendJson(res, 404, { error: "Unknown OAuth endpoint" });
  return true;
}
