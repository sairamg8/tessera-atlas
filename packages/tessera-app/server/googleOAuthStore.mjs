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
export const DEVICE_SCOPES = "https://www.googleapis.com/auth/drive.file email profile";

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
      const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const eq = line.indexOf("=");
        if (eq <= 0) continue;
        const k = line.slice(0, eq).trim();
        let v = line.slice(eq + 1).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
          if (v.length >= 2) v = v.slice(1, -1);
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

export function loadOAuthCredentials() {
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

export function loadStoredTokens() {
  if (!fs.existsSync(TOKENS_PATH)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(TOKENS_PATH, "utf8"));
    return parsed?.refresh_token ? parsed : null;
  } catch {
    return null;
  }
}

export function saveStoredTokens(tokens) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  const tmpPath = `${TOKENS_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(tokens, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, TOKENS_PATH);
  try { fs.chmodSync(TOKENS_PATH, 0o600); } catch { /* best effort */ }
}

export function clearStoredTokens() {
  if (fs.existsSync(TOKENS_PATH)) fs.unlinkSync(TOKENS_PATH);
}

export function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

export function readJsonBody(req) {
  if (!req || typeof req.on !== "function") {
    return Promise.resolve({});
  }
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
