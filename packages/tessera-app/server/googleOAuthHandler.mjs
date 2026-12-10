import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = path.join(os.homedir(), ".config", "tessera-atlas");
const DEFAULT_CREDS_PATH = path.join(CONFIG_DIR, "google_oauth.json");
const LEGACY_CREDS_PATHS = [
  path.join(os.homedir(), ".config", "tessera-flow", "google_oauth.json"),
  path.join(os.homedir(), ".config", "loreweft", "google_oauth.json")
];
const TOKENS_PATH = path.join(CONFIG_DIR, "google_tokens.json");
const DEVICE_SCOPES = "https://www.googleapis.com/auth/drive.file email profile";

function loadDotEnvVars() {
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../..", ".env"),
    path.resolve(SERVER_DIR, "../../..", ".env")
  ];
  const out = {};
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      for (const rawLine of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const eq = line.indexOf("=");
        if (eq <= 0) continue;
        const k = line.slice(0, eq).trim();
        let v = line.slice(eq + 1).trim();
        if (((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) && v.length >= 2) {
          v = v.slice(1, -1);
        }
        if (k && !(k in out)) out[k] = v;
      }
      break;
    } catch {
      // Ignore unreadable .env
    }
  }
  return out;
}

function loadOAuthCredentials() {
  const candidates = [
    process.env.TESSERA_GOOGLE_OAUTH_PATH,
    DEFAULT_CREDS_PATH,
    ...LEGACY_CREDS_PATHS
  ].filter(Boolean);
  for (const credsPath of candidates) {
    if (!fs.existsSync(credsPath)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(credsPath, "utf8"));
      const cfg = raw.installed ?? raw.web ?? raw;
      if (cfg?.client_id && cfg?.client_secret) {
        return {
          clientId: cfg.client_id,
          clientSecret: cfg.client_secret,
          tokenUri: cfg.token_uri || "https://oauth2.googleapis.com/token"
        };
      }
    } catch {
      // Fall through to next candidate or env/.env
    }
  }
  const dotEnv = loadDotEnvVars();
  const pick = (k) => (process.env[k] || dotEnv[k] || "").trim();
  const clientId = pick("TESSERA_GOOGLE_CLIENT_ID") || pick("LOREWEFT_GOOGLE_CLIENT_ID");
  const clientSecret = pick("TESSERA_GOOGLE_CLIENT_SECRET") || pick("LOREWEFT_GOOGLE_CLIENT_SECRET");
  if (clientId && clientSecret) {
    return {
      clientId,
      clientSecret,
      tokenUri: pick("TESSERA_GOOGLE_TOKEN_URI") || pick("LOREWEFT_GOOGLE_TOKEN_URI") || "https://oauth2.googleapis.com/token"
    };
  }
  return null;
}

function loadStoredTokens() {
  if (!fs.existsSync(TOKENS_PATH)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(TOKENS_PATH, "utf8"));
    return parsed?.refresh_token ? parsed : null;
  } catch {
    return null;
  }
}

function saveStoredTokens(tokens) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(TOKENS_PATH, JSON.stringify(tokens, null, 2), { mode: 0o600 });
}

function clearStoredTokens() {
  if (fs.existsSync(TOKENS_PATH)) fs.unlinkSync(TOKENS_PATH);
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8").trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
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
      sendJson(res, 400, { error: "Google OAuth credentials not found (.env or ~/.config/tessera-atlas/google_oauth.json)" });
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
      const expiresAt = Date.now() + (tokenData.expires_in ?? 3600) * 1000;
      const resolvedEmail = email ?? existing?.email ?? null;
      if (refreshToken) {
        saveStoredTokens({
          access_token: tokenData.access_token,
          refresh_token: refreshToken,
          expires_at_ms: expiresAt,
          email: resolvedEmail,
          updatedAt: Date.now()
        });
      }

      sendJson(res, 200, {
        status: "authorized",
        accessToken: tokenData.access_token,
        expiresAt,
        email: resolvedEmail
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
    const body = await readJsonBody(req);
    const forceRefresh = Boolean(body?.forceRefresh);
    if (!forceRefresh && saved.access_token && typeof saved.expires_at_ms === "number" && saved.expires_at_ms > Date.now() + 60_000) {
      sendJson(res, 200, {
        accessToken: saved.access_token,
        expiresAt: saved.expires_at_ms,
        email: saved.email ?? null
      });
      return true;
    }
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
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.access_token) {
        if (tokenData.error === "invalid_grant") clearStoredTokens();
        sendJson(res, 401, { error: tokenData.error || "Token refresh failed" });
        return true;
      }
      const expiresAt = Date.now() + (tokenData.expires_in ?? 3600) * 1000;
      saveStoredTokens({
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token || saved.refresh_token,
        expires_at_ms: expiresAt,
        email: saved.email ?? null,
        updatedAt: Date.now()
      });
      sendJson(res, 200, {
        accessToken: tokenData.access_token,
        expiresAt,
        email: saved.email ?? null
      });
      return true;
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Refresh failed" });
      return true;
    }
  }

  sendJson(res, 404, { error: "Unknown OAuth endpoint" });
  return true;
}
