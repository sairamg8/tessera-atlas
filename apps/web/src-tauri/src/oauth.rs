use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::process::Command;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

static MOBILE_CONFIG_DIR: OnceLock<PathBuf> = OnceLock::new();

#[allow(dead_code)]
pub fn set_app_config_dir(dir: &Path) {
    let _ = MOBILE_CONFIG_DIR.set(dir.to_path_buf());
}

const GOOGLE_AUTH_URI: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URI: &str = "https://oauth2.googleapis.com/token";
const GOOGLE_DEVICE_URI: &str = "https://oauth2.googleapis.com/device/code";
const DRIVE_DESKTOP_SCOPES: &str =
    "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata";
const DRIVE_DEVICE_SCOPE: &str = "https://www.googleapis.com/auth/drive.file email profile";

#[derive(Debug, Clone, Deserialize)]
struct InstalledCreds {
    client_id: String,
    #[serde(default)]
    client_secret: String,
    #[serde(default)]
    token_uri: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
enum RawOAuthFile {
    GoogleInstalled { installed: InstalledCreds },
    GoogleWeb { web: InstalledCreds },
    Flat(InstalledCreds),
}

#[derive(Debug, Clone)]
struct OAuthClientConfig {
    client_id: String,
    client_secret: String,
    token_uri: String,
    source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredTokens {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    expires_at_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleOAuthStatusDto {
    pub configured: bool,
    pub connected: bool,
    pub config_source: Option<String>,
    pub client_id_hint: Option<String>,
    pub expires_at_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowStartDto {
    pub device_code: String,
    pub user_code: String,
    pub verification_url: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowPollDto {
    pub status: String, // "pending" | "slow_down" | "authorized" | "error"
    pub access_token: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct DeviceCodeResponse {
    #[serde(default)]
    device_code: String,
    #[serde(default)]
    user_code: String,
    #[serde(default)]
    verification_url: String,
    #[serde(default = "default_device_expires")]
    expires_in: u64,
    #[serde(default = "default_device_interval")]
    interval: u64,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    error_description: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct TokenEndpointResponse {
    #[serde(default)]
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default = "default_expires_in")]
    expires_in: u64,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    error_description: Option<String>,
}

fn default_expires_in() -> u64 {
    3600
}

fn default_device_expires() -> u64 {
    1800
}

fn default_device_interval() -> u64 {
    5
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn home_dir() -> Result<PathBuf, String> {
    std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map(PathBuf::from)
        .map_err(|_| "Could not resolve home directory".to_string())
}

fn loreweft_config_dir() -> Result<PathBuf, String> {
    if let Some(dir) = MOBILE_CONFIG_DIR.get() {
        fs::create_dir_all(dir).map_err(|e| format!("Failed to create config dir: {}", e))?;
        return Ok(dir.clone());
    }
    let dir = home_dir()?.join(".config").join("loreweft");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config dir: {}", e))?;
    Ok(dir)
}

fn tokens_path() -> Result<PathBuf, String> {
    Ok(loreweft_config_dir()?.join("google_tokens.json"))
}

fn loreweft_oauth_path() -> Result<PathBuf, String> {
    Ok(loreweft_config_dir()?.join("google_oauth.json"))
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn write_private_file(path: &PathBuf, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Create dir failed: {}", e))?;
    }
    let tmp = path.with_extension("tmp");
    {
        #[cfg(unix)]
        let mut f = {
            use std::os::unix::fs::OpenOptionsExt;
            fs::OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .mode(0o600)
                .open(&tmp)
                .map_err(|e| format!("Create file failed: {}", e))?
        };
        #[cfg(not(unix))]
        let mut f = fs::File::create(&tmp).map_err(|e| format!("Create file failed: {}", e))?;
        f.write_all(content.as_bytes())
            .map_err(|e| format!("Write failed: {}", e))?;
        f.sync_all().map_err(|e| format!("Sync failed: {}", e))?;
    }
    fs::rename(&tmp, path).map_err(|e| format!("Rename failed: {}", e))
}

fn parse_oauth_file(path: &PathBuf, source_label: &str) -> Option<OAuthClientConfig> {
    let raw = fs::read_to_string(path).ok()?;
    let parsed: RawOAuthFile = serde_json::from_str(&raw).ok()?;
    let creds = match parsed {
        RawOAuthFile::GoogleInstalled { installed } => installed,
        RawOAuthFile::GoogleWeb { web } => web,
        RawOAuthFile::Flat(c) => c,
    };
    if creds.client_id.trim().is_empty() {
        return None;
    }
    Some(OAuthClientConfig {
        client_id: creds.client_id.trim().to_string(),
        client_secret: creds.client_secret.trim().to_string(),
        token_uri: creds
            .token_uri
            .filter(|u| !u.trim().is_empty())
            .unwrap_or_else(|| GOOGLE_TOKEN_URI.to_string()),
        source: source_label.to_string(),
    })
}

fn resolve_oauth_config() -> Option<OAuthClientConfig> {
    if let Ok(cid) = std::env::var("LOREWEFT_GOOGLE_CLIENT_ID") {
        let cid = cid.trim().to_string();
        if !cid.is_empty() {
            let secret = std::env::var("LOREWEFT_GOOGLE_CLIENT_SECRET")
                .unwrap_or_default()
                .trim()
                .to_string();
            return Some(OAuthClientConfig {
                client_id: cid,
                client_secret: secret,
                token_uri: GOOGLE_TOKEN_URI.to_string(),
                source: "env:LOREWEFT_GOOGLE_CLIENT_ID".to_string(),
            });
        }
    }

    if let Ok(p) = loreweft_oauth_path() {
        if let Some(cfg) = parse_oauth_file(&p, "~/.config/loreweft/google_oauth.json") {
            return Some(cfg);
        }
    }

    if let Some(dir) = MOBILE_CONFIG_DIR.get() {
        let mobile_tessera = dir.join("tessera-flow").join("google_oauth.json");
        if let Some(cfg) = parse_oauth_file(&mobile_tessera, "tessera-flow/google_oauth.json") {
            return Some(cfg);
        }
    }

    if let Ok(home) = home_dir() {
        let shared_tessera = home
            .join(".config")
            .join("tessera-flow")
            .join("google_oauth.json");
        if let Some(cfg) = parse_oauth_file(
            &shared_tessera,
            "~/.config/tessera-flow/google_oauth.json",
        ) {
            return Some(cfg);
        }
    }

    // Compile-time embedded OAuth client from .env / ~/.config/tessera-flow/google_oauth.json
    if let Some(cid) = option_env!("LOREWEFT_EMBEDDED_GOOGLE_CLIENT_ID") {
        let cid = cid.trim().to_string();
        if !cid.is_empty() {
            let secret = option_env!("LOREWEFT_EMBEDDED_GOOGLE_CLIENT_SECRET")
                .unwrap_or("")
                .trim()
                .to_string();
            let token_uri = option_env!("LOREWEFT_EMBEDDED_GOOGLE_TOKEN_URI")
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(GOOGLE_TOKEN_URI)
                .to_string();
            return Some(OAuthClientConfig {
                client_id: cid,
                client_secret: secret,
                token_uri,
                source: "built-in Google OAuth".to_string(),
            });
        }
    }

    None
}

fn load_tokens() -> Option<StoredTokens> {
    if let Ok(path) = tokens_path() {
        if let Ok(raw) = fs::read_to_string(path) {
            if let Ok(parsed) = serde_json::from_str::<StoredTokens>(&raw) {
                return Some(parsed);
            }
        }
    }
    if let Some(tessera_tok) = crate::tessera::oauth_storage::load_own_stored_tokens() {
        return Some(StoredTokens {
            access_token: String::new(),
            refresh_token: Some(tessera_tok.refresh_token),
            expires_at_ms: 0,
        });
    }
    None
}

fn save_tokens(tokens: &StoredTokens) -> Result<(), String> {
    let path = tokens_path()?;
    let serialized = serde_json::to_string_pretty(tokens)
        .map_err(|e| format!("Serialize tokens failed: {}", e))?;
    write_private_file(&path, &serialized)?;
    if let Some(rt) = tokens.refresh_token.as_ref().filter(|s| !s.is_empty()) {
        let _ = crate::tessera::oauth_storage::save_own_stored_tokens(
            &crate::tessera::oauth_types::StoredTokens {
                refresh_token: rt.clone(),
                email: None,
                updated_at: now_ms(),
            },
        );
    }
    Ok(())
}

/// Builds a preconfigured rustls HTTP client backed by Mozilla `webpki-roots`.
/// Using explicit roots avoids `rustls-platform-verifier`'s Android JNI requirement,
/// which would otherwise panic on Tokio worker threads inside async Tauri commands.
fn build_oauth_http_client() -> Result<reqwest::Client, String> {
    let mut root_store = rustls::RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());

    let tls_config = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .map_err(|e| format!("Failed to configure TLS protocol versions: {}", e))?
    .with_root_certificates(root_store)
    .with_no_client_auth();

    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .tls_backend_preconfigured(tls_config)
        .build()
        .map_err(|e| format!("Failed to build OAuth HTTP client: {}", e))
}

fn random_urlsafe(num_bytes: usize) -> Result<String, String> {
    let mut buf = vec![0u8; num_bytes];
    getrandom::fill(&mut buf).map_err(|e| format!("RNG error: {}", e))?;
    Ok(URL_SAFE_NO_PAD.encode(&buf))
}

fn url_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}

fn url_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn parse_query_params(target: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let query = match target.split_once('?') {
        Some((_, q)) => q,
        None => return map,
    };
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            map.insert(url_decode(k), url_decode(v));
        }
    }
    map
}

fn open_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    let status = Command::new("xdg-open").arg(url).spawn();
    #[cfg(target_os = "macos")]
    let status = Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let status = Command::new("cmd").args(["/C", "start", "", url]).spawn();

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = url;
        return Err(
            "Native mobile OAuth browser launch is not wired yet — use Manual Token or Encrypted Backup in Sync settings."
                .to_string(),
        );
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    status
        .map(|_| ())
        .map_err(|e| format!("Failed to open browser: {}", e))
}

fn hint_client_id(cid: &str) -> String {
    if cid.len() <= 18 {
        cid.to_string()
    } else {
        format!("{}…{}", &cid[..10], &cid[cid.len() - 8..])
    }
}

fn wait_for_loopback_code(
    listener: TcpListener,
    expected_state: &str,
    timeout: Duration,
) -> Result<String, String> {
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Listener config error: {}", e))?;

    let deadline = SystemTime::now() + timeout;
    loop {
        if SystemTime::now() > deadline {
            return Err("Google sign-in timed out (3 minutes). Please try again.".to_string());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let first_line = req.lines().next().unwrap_or("");
                let target = first_line.split_whitespace().nth(1).unwrap_or("/");

                if !target.starts_with("/callback") {
                    let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                    continue;
                }

                let params = parse_query_params(target);
                if let Some(err) = params.get("error") {
                    let safe_err = escape_html(err);
                    let html = format!(
                        "<!doctype html><html><body style=\"font-family:system-ui;background:#1b1816;color:#dfd7ca;display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h2>Sign-in cancelled</h2><p>{}</p><p>You may close this window.</p></div></body></html>",
                        safe_err
                    );
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        html.len(),
                        html
                    );
                    let _ = stream.write_all(resp.as_bytes());
                    return Err(format!("Google OAuth denied: {}", err));
                }

                let state_ok = params.get("state").map(|s| s.as_str()) == Some(expected_state);
                let code = params.get("code").cloned();

                if !state_ok || code.is_none() {
                    let html = "<!doctype html><html><body style=\"font-family:system-ui;padding:40px\"><h2>Invalid OAuth state</h2><p>Please retry from Loreweft.</p></body></html>";
                    let resp = format!(
                        "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        html.len(),
                        html
                    );
                    let _ = stream.write_all(resp.as_bytes());
                    return Err("OAuth state verification failed.".to_string());
                }

                let html = "<!doctype html><html><body style=\"font-family:system-ui;background:#1b1816;color:#dfd7ca;display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center;max-width:420px;padding:24px;border:1px solid #332d28;border-radius:14px;background:#231f1c\"><h2 style=\"color:#d49b54;margin-top:0\">Loreweft Connected</h2><p>Google Drive (appDataFolder) authorization succeeded. You can close this tab and return to Loreweft.</p></div></body></html>";
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    html.len(),
                    html
                );
                let _ = stream.write_all(resp.as_bytes());
                return Ok(code.unwrap());
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(e) => return Err(format!("Loopback listener error: {}", e)),
        }
    }
}

#[tauri::command]
pub fn oauth_google_status() -> GoogleOAuthStatusDto {
    let cfg = resolve_oauth_config();
    let tokens = load_tokens();
    let connected = tokens
        .as_ref()
        .map(|t| !t.access_token.is_empty() && (t.refresh_token.is_some() || t.expires_at_ms > now_ms() + 30_000))
        .unwrap_or(false);

    GoogleOAuthStatusDto {
        configured: cfg.is_some(),
        connected,
        config_source: cfg.as_ref().map(|c| c.source.clone()),
        client_id_hint: cfg.as_ref().map(|c| hint_client_id(&c.client_id)),
        expires_at_ms: tokens.map(|t| t.expires_at_ms),
    }
}

#[tauri::command]
pub fn oauth_google_save_config(client_id: String, client_secret: String) -> Result<(), String> {
    let cid = client_id.trim();
    if cid.is_empty() {
        return Err("Google OAuth Client ID is required.".to_string());
    }
    let payload = serde_json::json!({
        "installed": {
            "client_id": cid,
            "client_secret": client_secret.trim(),
            "auth_uri": GOOGLE_AUTH_URI,
            "token_uri": GOOGLE_TOKEN_URI
        }
    });
    let path = loreweft_oauth_path()?;
    let content = serde_json::to_string_pretty(&payload)
        .map_err(|e| format!("Serialize config failed: {}", e))?;
    write_private_file(&path, &content)
}

#[tauri::command]
pub fn oauth_google_disconnect() -> Result<(), String> {
    let path = tokens_path()?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("Failed to remove tokens: {}", e))?;
    }
    crate::tessera::oauth_storage::clear_own_stored_tokens();
    Ok(())
}

#[tauri::command]
pub async fn oauth_google_sign_in() -> Result<String, String> {
    let cfg = resolve_oauth_config().ok_or_else(|| {
        "No Google OAuth client configured. Save your Client ID or place google_oauth.json in ~/.config/loreweft/."
            .to_string()
    })?;

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind local OAuth callback port: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read callback port: {}", e))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{}/callback", port);

    let code_verifier = random_urlsafe(48)?;
    let challenge_hash = Sha256::digest(code_verifier.as_bytes());
    let code_challenge = URL_SAFE_NO_PAD.encode(challenge_hash);
    let state = random_urlsafe(24)?;

    let auth_url = format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&access_type=offline&prompt=consent&code_challenge={}&code_challenge_method=S256&state={}",
        GOOGLE_AUTH_URI,
        url_encode(&cfg.client_id),
        url_encode(&redirect_uri),
        url_encode(DRIVE_DESKTOP_SCOPES),
        url_encode(&code_challenge),
        url_encode(&state)
    );

    open_browser(&auth_url)?;

    let expected_state = state.clone();
    let auth_code = tauri::async_runtime::spawn_blocking(move || {
        wait_for_loopback_code(listener, &expected_state, Duration::from_secs(180))
    })
    .await
    .map_err(|e| format!("OAuth task join error: {}", e))??;

    let mut form: Vec<(&str, String)> = vec![
        ("code", auth_code),
        ("client_id", cfg.client_id.clone()),
        ("redirect_uri", redirect_uri),
        ("grant_type", "authorization_code".to_string()),
        ("code_verifier", code_verifier),
    ];
    if !cfg.client_secret.is_empty() {
        form.push(("client_secret", cfg.client_secret.clone()));
    }

    let client = build_oauth_http_client()?;
    let res = client
        .post(&cfg.token_uri)
        .form(&form)
        .send()
        .await
        .map_err(|e| format!("Token exchange network error: {}", e))?;

    if !res.status().is_success() {
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        return Err(format!("Google token exchange failed ({}): {}", status, body));
    }

    let tok: TokenEndpointResponse = res
        .json()
        .await
        .map_err(|e| format!("Failed to parse token response: {}", e))?;

    let existing_refresh = load_tokens().and_then(|t| t.refresh_token);
    let stored = StoredTokens {
        access_token: tok.access_token.clone(),
        refresh_token: tok.refresh_token.or(existing_refresh),
        expires_at_ms: now_ms() + tok.expires_in.saturating_mul(1000),
    };
    save_tokens(&stored)?;

    Ok(stored.access_token)
}

#[tauri::command]
pub async fn oauth_google_access_token(force_refresh: Option<bool>) -> Result<String, String> {
    let tokens = load_tokens()
        .ok_or_else(|| "Not signed in to Google Drive. Click 'Sign in with Google' first.".to_string())?;

    // Still valid with 60s safety buffer unless caller forces refresh (e.g., after 401)
    if !force_refresh.unwrap_or(false)
        && !tokens.access_token.is_empty()
        && tokens.expires_at_ms > now_ms() + 60_000
    {
        return Ok(tokens.access_token);
    }

    let refresh_token = tokens.refresh_token.clone().ok_or_else(|| {
        "Google Drive session expired and no refresh token is available. Please sign in again.".to_string()
    })?;

    let cfg = resolve_oauth_config()
        .ok_or_else(|| "Google OAuth client configuration missing.".to_string())?;

    let mut form: Vec<(&str, String)> = vec![
        ("client_id", cfg.client_id.clone()),
        ("refresh_token", refresh_token.clone()),
        ("grant_type", "refresh_token".to_string()),
    ];
    if !cfg.client_secret.is_empty() {
        form.push(("client_secret", cfg.client_secret.clone()));
    }

    let client = build_oauth_http_client()?;
    let res = client
        .post(&cfg.token_uri)
        .form(&form)
        .send()
        .await
        .map_err(|e| format!("Token refresh network error: {}", e))?;

    if !res.status().is_success() {
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        if body.contains("invalid_grant") || status.as_u16() == 400 || status.as_u16() == 401 {
            if let Ok(path) = tokens_path() {
                let _ = fs::remove_file(path);
            }
        }
        return Err(format!("Google token refresh failed ({}): {}", status, body));
    }

    let tok: TokenEndpointResponse = res
        .json()
        .await
        .map_err(|e| format!("Failed to parse refresh response: {}", e))?;

    let updated = StoredTokens {
        access_token: tok.access_token.clone(),
        refresh_token: tok.refresh_token.or(Some(refresh_token)),
        expires_at_ms: now_ms() + tok.expires_in.saturating_mul(1000),
    };
    save_tokens(&updated)?;

    Ok(updated.access_token)
}

#[tauri::command]
pub async fn oauth_google_device_start() -> Result<DeviceFlowStartDto, String> {
    let cfg = resolve_oauth_config().ok_or_else(|| {
        "Google OAuth client is not configured.".to_string()
    })?;

    let client = build_oauth_http_client()?;
    let res = client
        .post(GOOGLE_DEVICE_URI)
        .form(&[
            ("client_id", cfg.client_id.as_str()),
            ("scope", DRIVE_DEVICE_SCOPE),
        ])
        .send()
        .await
        .map_err(|e| format!("Failed to reach Google OAuth: {}", e))?;

    let status = res.status();
    let parsed: DeviceCodeResponse = res
        .json()
        .await
        .map_err(|e| format!("Invalid Google OAuth response ({}): {}", status, e))?;

    if !status.is_success() || parsed.device_code.is_empty() || parsed.user_code.is_empty() {
        let msg = parsed
            .error_description
            .or(parsed.error)
            .unwrap_or_else(|| format!("Google OAuth error (HTTP {})", status));
        return Err(msg);
    }

    Ok(DeviceFlowStartDto {
        device_code: parsed.device_code,
        user_code: parsed.user_code,
        verification_url: if parsed.verification_url.is_empty() {
            "https://www.google.com/device".to_string()
        } else {
            parsed.verification_url
        },
        expires_in: parsed.expires_in,
        interval: parsed.interval.max(3),
    })
}

#[tauri::command]
pub async fn oauth_google_device_poll(device_code: String) -> Result<DeviceFlowPollDto, String> {
    let cfg = match resolve_oauth_config() {
        Some(c) => c,
        None => {
            return Ok(DeviceFlowPollDto {
                status: "error".to_string(),
                access_token: None,
                error: Some("Google OAuth credentials missing".to_string()),
            });
        }
    };

    let mut form: Vec<(&str, String)> = vec![
        ("client_id", cfg.client_id.clone()),
        ("device_code", device_code),
        (
            "grant_type",
            "urn:ietf:params:oauth:grant-type:device_code".to_string(),
        ),
    ];
    if !cfg.client_secret.is_empty() {
        form.push(("client_secret", cfg.client_secret.clone()));
    }

    let client = build_oauth_http_client()?;
    let res = match client.post(&cfg.token_uri).form(&form).send().await {
        Ok(r) => r,
        Err(_) => {
            return Ok(DeviceFlowPollDto {
                status: "pending".to_string(),
                access_token: None,
                error: None,
            });
        }
    };

    let status = res.status();
    let tok: TokenEndpointResponse = match res.json().await {
        Ok(t) => t,
        Err(_) => {
            return Ok(DeviceFlowPollDto {
                status: "pending".to_string(),
                access_token: None,
                error: None,
            });
        }
    };

    if !status.is_success() || tok.access_token.is_empty() {
        let code = tok.error.as_deref().unwrap_or("");
        if code == "authorization_pending" || code.is_empty() && status.is_server_error() {
            return Ok(DeviceFlowPollDto {
                status: "pending".to_string(),
                access_token: None,
                error: None,
            });
        }
        if code == "slow_down" {
            return Ok(DeviceFlowPollDto {
                status: "slow_down".to_string(),
                access_token: None,
                error: None,
            });
        }
        return Ok(DeviceFlowPollDto {
            status: "error".to_string(),
            access_token: None,
            error: Some(
                tok.error_description
                    .or(tok.error)
                    .unwrap_or_else(|| format!("Authorization failed ({})", status)),
            ),
        });
    }

    let existing_refresh = load_tokens().and_then(|t| t.refresh_token);
    let stored = StoredTokens {
        access_token: tok.access_token.clone(),
        refresh_token: tok.refresh_token.or(existing_refresh),
        expires_at_ms: now_ms() + tok.expires_in.saturating_mul(1000),
    };
    save_tokens(&stored)?;

    Ok(DeviceFlowPollDto {
        status: "authorized".to_string(),
        access_token: Some(stored.access_token),
        error: None,
    })
}

#[cfg(test)]
mod tests {
    use super::build_oauth_http_client;

    #[test]
    fn builds_preconfigured_webpki_http_client() {
        let client = build_oauth_http_client();
        assert!(client.is_ok(), "expected TLS client to build cleanly: {:?}", client.err());
    }
}
