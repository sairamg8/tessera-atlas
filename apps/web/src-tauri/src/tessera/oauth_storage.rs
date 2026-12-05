use super::oauth_types::*;
use serde::Deserialize;
use std::fs;
#[cfg(mobile)]
use std::path::Path;
use std::path::PathBuf;
#[cfg(mobile)]
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(mobile)]
static MOBILE_CONFIG_DIR: OnceLock<PathBuf> = OnceLock::new();

#[cfg(mobile)]
pub(crate) fn set_mobile_config_dir(dir: &Path) {
    let _ = MOBILE_CONFIG_DIR.set(dir.to_path_buf());
}

pub(crate) fn unix_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn config_dir() -> PathBuf {
    #[cfg(mobile)]
    {
        if let Some(dir) = MOBILE_CONFIG_DIR.get() {
            return dir.join("tessera-flow");
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            if !appdata.trim().is_empty() {
                return PathBuf::from(appdata).join("tessera-flow");
            }
        }
    }
    if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
        if !xdg.trim().is_empty() {
            return PathBuf::from(xdg).join("tessera-flow");
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".config").join("tessera-flow");
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        return PathBuf::from(profile).join(".config").join("tessera-flow");
    }
    PathBuf::from(".tessera-flow")
}

pub(crate) fn creds_path() -> PathBuf {
    if let Ok(custom) = std::env::var("TESSERA_GOOGLE_OAUTH_PATH") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    let primary = config_dir().join("google_oauth.json");
    if primary.exists() {
        return primary;
    }
    if let Ok(home) = std::env::var("HOME") {
        let legacy = PathBuf::from(home)
            .join(".config")
            .join("tessera-flow")
            .join("google_oauth.json");
        if legacy.exists() {
            return legacy;
        }
    }
    primary
}

pub(crate) fn tokens_path() -> PathBuf {
    config_dir().join("google_tokens.json")
}

pub(crate) fn parse_oauth_creds_json(raw: &str) -> Option<OAuthCreds> {
    let parsed: OAuthJsonFile = serde_json::from_str(raw).ok()?;
    let cfg = parsed.installed.or(parsed.web).or_else(|| {
        Some(OAuthClientEntry {
            client_id: parsed.client_id?,
            client_secret: parsed.client_secret?,
            token_uri: parsed.token_uri,
        })
    })?;
    let client_id = cfg.client_id.trim().to_string();
    let client_secret = cfg.client_secret.trim().to_string();
    if client_id.is_empty() || client_secret.is_empty() {
        return None;
    }
    let token_uri = cfg
        .token_uri
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "https://oauth2.googleapis.com/token".to_string());
    if !token_uri.to_ascii_lowercase().starts_with("https://") {
        return None;
    }
    Some(OAuthCreds {
        client_id,
        client_secret,
        token_uri,
    })
}

fn loreweft_config_dir_fallback() -> Option<PathBuf> {
    #[cfg(mobile)]
    {
        if let Some(dir) = MOBILE_CONFIG_DIR.get() {
            return Some(dir.clone());
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        return Some(PathBuf::from(home).join(".config").join("loreweft"));
    }
    None
}

pub(crate) fn load_oauth_credentials() -> Option<OAuthCreds> {
    if let Ok(raw) = fs::read_to_string(creds_path()) {
        if let Some(creds) = parse_oauth_creds_json(&raw) {
            return Some(creds);
        }
    }
    if let Some(lw_dir) = loreweft_config_dir_fallback() {
        if let Ok(raw) = fs::read_to_string(lw_dir.join("google_oauth.json")) {
            if let Some(creds) = parse_oauth_creds_json(&raw) {
                return Some(creds);
            }
        }
    }
    if let (Ok(client_id), Ok(client_secret)) = (
        std::env::var("TESSERA_GOOGLE_CLIENT_ID"),
        std::env::var("TESSERA_GOOGLE_CLIENT_SECRET"),
    ) {
        let cid = client_id.trim().to_string();
        let csec = client_secret.trim().to_string();
        if !cid.is_empty() && !csec.is_empty() {
            let token_uri = std::env::var("TESSERA_GOOGLE_TOKEN_URI")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "https://oauth2.googleapis.com/token".to_string());
            return Some(OAuthCreds {
                client_id: cid,
                client_secret: csec,
                token_uri,
            });
        }
    }
    let emb_id = option_env!("LOREWEFT_EMBEDDED_GOOGLE_CLIENT_ID")
        .unwrap_or("")
        .trim();
    if !emb_id.is_empty() {
        let emb_sec = option_env!("LOREWEFT_EMBEDDED_GOOGLE_CLIENT_SECRET")
            .unwrap_or("")
            .trim()
            .to_string();
        let emb_uri = option_env!("LOREWEFT_EMBEDDED_GOOGLE_TOKEN_URI")
            .unwrap_or("https://oauth2.googleapis.com/token")
            .trim()
            .to_string();
        return Some(OAuthCreds {
            client_id: emb_id.to_string(),
            client_secret: emb_sec,
            token_uri: if emb_uri.is_empty() {
                "https://oauth2.googleapis.com/token".to_string()
            } else {
                emb_uri
            },
        });
    }
    None
}

#[derive(Deserialize)]
struct LoreweftTokenMirror {
    #[serde(default)]
    refresh_token: Option<String>,
}

pub(crate) fn load_own_stored_tokens() -> Option<StoredTokens> {
    let raw = fs::read_to_string(tokens_path()).ok()?;
    let parsed: StoredTokens = serde_json::from_str(&raw).ok()?;
    if parsed.refresh_token.is_empty() {
        None
    } else {
        Some(parsed)
    }
}

pub(crate) fn load_stored_tokens() -> Option<StoredTokens> {
    if let Some(own) = load_own_stored_tokens() {
        return Some(own);
    }
    if let Some(lw_dir) = loreweft_config_dir_fallback() {
        if let Ok(raw) = fs::read_to_string(lw_dir.join("google_tokens.json")) {
            if let Ok(parsed) = serde_json::from_str::<LoreweftTokenMirror>(&raw) {
                if let Some(rt) = parsed.refresh_token.filter(|s| !s.is_empty()) {
                    return Some(StoredTokens {
                        refresh_token: rt,
                        email: None,
                        updated_at: unix_now_ms(),
                    });
                }
            }
        }
    }
    None
}

pub(crate) fn atomic_write_private(path: &PathBuf, content: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
        }
    }
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, content).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp_path, path).map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn save_own_stored_tokens(tokens: &StoredTokens) -> Result<(), String> {
    let payload = serde_json::to_string_pretty(tokens).map_err(|e| e.to_string())?;
    atomic_write_private(&tokens_path(), &payload)
}

pub(crate) fn clear_own_stored_tokens() {
    let path = tokens_path();
    if path.exists() {
        let _ = fs::remove_file(path);
    }
}

pub(crate) fn save_stored_tokens(tokens: &StoredTokens) -> Result<(), String> {
    save_own_stored_tokens(tokens)?;
    if let Some(lw_dir) = loreweft_config_dir_fallback() {
        let lw_tokens_path = lw_dir.join("google_tokens.json");
        let lw_json = serde_json::json!({
            "access_token": "",
            "refresh_token": tokens.refresh_token,
            "expires_at_ms": 0u64,
        });
        if let Ok(serialized) = serde_json::to_string_pretty(&lw_json) {
            let _ = atomic_write_private(&lw_tokens_path, &serialized);
        }
    }
    Ok(())
}

pub(crate) fn clear_stored_tokens() {
    clear_own_stored_tokens();
    if let Some(lw_dir) = loreweft_config_dir_fallback() {
        let lw_tokens_path = lw_dir.join("google_tokens.json");
        if lw_tokens_path.exists() {
            let _ = fs::remove_file(lw_tokens_path);
        }
    }
}
