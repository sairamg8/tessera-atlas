use super::types::{OAuthClientConfig, RawOAuthFile, StoredTokens};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) const GOOGLE_TOKEN_URI: &str = "https://oauth2.googleapis.com/token";

static MOBILE_CONFIG_DIR: OnceLock<PathBuf> = OnceLock::new();

#[allow(dead_code)]
pub fn set_app_config_dir(dir: &Path) {
    let _ = MOBILE_CONFIG_DIR.set(dir.to_path_buf());
}

pub fn unix_now_ms() -> u64 {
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

pub fn atlas_config_dir() -> Result<PathBuf, String> {
    if let Some(dir) = MOBILE_CONFIG_DIR.get() {
        let target = dir.join("tessera-atlas");
        fs::create_dir_all(&target).map_err(|e| format!("Failed to create config dir: {}", e))?;
        return Ok(target);
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            if !appdata.trim().is_empty() {
                let target = PathBuf::from(appdata).join("tessera-atlas");
                fs::create_dir_all(&target)
                    .map_err(|e| format!("Failed to create config dir: {}", e))?;
                return Ok(target);
            }
        }
    }
    if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
        if !xdg.trim().is_empty() {
            let target = PathBuf::from(xdg).join("tessera-atlas");
            fs::create_dir_all(&target)
                .map_err(|e| format!("Failed to create config dir: {}", e))?;
            return Ok(target);
        }
    }
    let dir = home_dir()?.join(".config").join("tessera-atlas");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config dir: {}", e))?;
    Ok(dir)
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn loreweft_config_dir() -> Result<PathBuf, String> {
    atlas_config_dir()
}

pub fn tessera_config_dir() -> PathBuf {
    atlas_config_dir().unwrap_or_else(|_| PathBuf::from(".tessera-atlas"))
}

pub fn atlas_oauth_path() -> Result<PathBuf, String> {
    Ok(atlas_config_dir()?.join("google_oauth.json"))
}

pub fn atlas_tokens_path() -> Result<PathBuf, String> {
    Ok(atlas_config_dir()?.join("google_tokens.json"))
}

pub fn loreweft_oauth_path() -> Result<PathBuf, String> {
    atlas_oauth_path()
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn loreweft_tokens_path() -> Result<PathBuf, String> {
    atlas_tokens_path()
}

pub fn tessera_creds_path() -> PathBuf {
    if let Ok(custom) = std::env::var("TESSERA_GOOGLE_OAUTH_PATH") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    if let Ok(primary) = atlas_oauth_path() {
        return primary;
    }
    tessera_config_dir().join("google_oauth.json")
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn tessera_tokens_path() -> PathBuf {
    atlas_tokens_path().unwrap_or_else(|_| tessera_config_dir().join("google_tokens.json"))
}

static PRIVATE_FILE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub fn write_private_file(path: &Path, content: &str) -> Result<(), String> {
    let _guard = PRIVATE_FILE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Create dir failed: {}", e))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
        }
    }
    static TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let seq = TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp = path.with_file_name(format!(
        ".{}.{}.{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("file"),
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0),
        seq
    ));
    let write_res = (|| -> Result<(), String> {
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
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }
    if let Err(err) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Rename failed: {}", err));
    }
    Ok(())
}

fn has_loopback_redirect_uri(uris: &[String]) -> bool {
    uris.iter().any(|u| {
        let lower = u.trim().to_ascii_lowercase();
        lower.starts_with("http://localhost")
            || lower.starts_with("http://127.0.0.1")
            || lower.starts_with("http://[::1]")
    })
}

fn parse_env_bool(key: &str) -> bool {
    std::env::var(key)
        .ok()
        .map(|s| matches!(s.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
        .unwrap_or(false)
}

pub fn parse_oauth_creds_json(
    raw: &str,
    source_label: &str,
    require_secret: bool,
) -> Option<OAuthClientConfig> {
    let parsed: RawOAuthFile = serde_json::from_str(raw).ok()?;
    let creds = match parsed {
        RawOAuthFile::GoogleInstalled { installed } => installed,
        RawOAuthFile::GoogleWeb { web } => web,
        RawOAuthFile::Flat(c) => c,
    };
    let client_id = creds.client_id.trim().to_string();
    let client_secret = creds.client_secret.trim().to_string();
    if client_id.is_empty() || (require_secret && client_secret.is_empty()) {
        return None;
    }
    let token_uri = creds
        .token_uri
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| GOOGLE_TOKEN_URI.to_string());
    if !token_uri.to_ascii_lowercase().starts_with("https://") {
        return None;
    }
    let supports_loopback_pkce = has_loopback_redirect_uri(&creds.redirect_uris);
    Some(OAuthClientConfig {
        client_id,
        client_secret,
        token_uri,
        source: source_label.to_string(),
        supports_loopback_pkce,
    })
}

fn parse_oauth_file(path: &Path, source_label: &str) -> Option<OAuthClientConfig> {
    let raw = fs::read_to_string(path).ok()?;
    parse_oauth_creds_json(&raw, source_label, false)
}

pub fn resolve_oauth_config() -> Option<OAuthClientConfig> {
    if let Ok(custom) = std::env::var("TESSERA_GOOGLE_OAUTH_PATH") {
        let custom = custom.trim();
        if !custom.is_empty() {
            if let Some(cfg) = parse_oauth_file(Path::new(custom), custom) {
                return Some(cfg);
            }
        }
    }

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
                supports_loopback_pkce: parse_env_bool("LOREWEFT_GOOGLE_SUPPORTS_LOOPBACK"),
            });
        }
    }

    if let Ok(cid) = std::env::var("TESSERA_GOOGLE_CLIENT_ID") {
        let cid = cid.trim().to_string();
        if !cid.is_empty() {
            let secret = std::env::var("TESSERA_GOOGLE_CLIENT_SECRET")
                .unwrap_or_default()
                .trim()
                .to_string();
            let token_uri = std::env::var("TESSERA_GOOGLE_TOKEN_URI")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| GOOGLE_TOKEN_URI.to_string());
            return Some(OAuthClientConfig {
                client_id: cid,
                client_secret: secret,
                token_uri,
                source: "env:TESSERA_GOOGLE_CLIENT_ID".to_string(),
                supports_loopback_pkce: parse_env_bool("TESSERA_GOOGLE_SUPPORTS_LOOPBACK"),
            });
        }
    }

    if let Ok(p) = atlas_oauth_path() {
        if let Some(cfg) = parse_oauth_file(&p, "~/.config/tessera-atlas/google_oauth.json") {
            return Some(cfg);
        }
    }

    // Read-only convenience fallbacks for pre-existing standalone OAuth client JSONs
    if let Ok(home) = home_dir() {
        let legacy_lw = home.join(".config").join("loreweft").join("google_oauth.json");
        if let Some(cfg) = parse_oauth_file(&legacy_lw, "~/.config/loreweft/google_oauth.json") {
            return Some(cfg);
        }
        let legacy_ts = home
            .join(".config")
            .join("tessera-flow")
            .join("google_oauth.json");
        if let Some(cfg) = parse_oauth_file(&legacy_ts, "~/.config/tessera-flow/google_oauth.json") {
            return Some(cfg);
        }
    }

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
            let supports_loopback_pkce = matches!(
                option_env!("LOREWEFT_EMBEDDED_GOOGLE_SUPPORTS_LOOPBACK"),
                Some("1" | "true")
            );
            return Some(OAuthClientConfig {
                client_id: cid,
                client_secret: secret,
                token_uri,
                source: "built-in Google OAuth".to_string(),
                supports_loopback_pkce,
            });
        }
    }

    None
}

fn read_tokens_from(path: &Path) -> Option<StoredTokens> {
    let raw = fs::read_to_string(path).ok()?;
    let parsed: StoredTokens = serde_json::from_str(&raw).ok()?;
    let has_access = !parsed.access_token.is_empty();
    let has_refresh = parsed
        .refresh_token
        .as_deref()
        .map(|s| !s.is_empty())
        .unwrap_or(false);
    if !has_access && !has_refresh {
        return None;
    }
    Some(parsed)
}

pub fn load_tokens() -> Option<StoredTokens> {
    if let Ok(path) = atlas_tokens_path() {
        if let Some(tok) = read_tokens_from(&path) {
            return Some(tok);
        }
    }
    None
}

pub fn save_tokens(tokens: &StoredTokens) -> Result<(), String> {
    let mut normalized = tokens.clone();
    if normalized.updated_at == 0 {
        normalized.updated_at = unix_now_ms();
    }
    let serialized = serde_json::to_string_pretty(&normalized)
        .map_err(|e| format!("Serialize tokens failed: {}", e))?;

    let path = atlas_tokens_path()?;
    write_private_file(&path, &serialized)
}

pub fn clear_tokens() -> Result<(), String> {
    if let Ok(path) = atlas_tokens_path() {
        if path.exists() {
            fs::remove_file(&path).map_err(|e| format!("Failed to remove tokens: {}", e))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_installed_web_and_flat_oauth_credentials() {
        let installed = r#"{"installed":{"client_id":"cid-1","client_secret":"sec-1"}}"#;
        let parsed_i = parse_oauth_creds_json(installed, "test", true).expect("installed valid");
        assert_eq!(parsed_i.client_id, "cid-1");
        assert_eq!(parsed_i.client_secret, "sec-1");
        assert_eq!(parsed_i.token_uri, GOOGLE_TOKEN_URI);
        assert!(!parsed_i.supports_loopback_pkce);

        let installed_desktop = r#"{"installed":{"client_id":"cid-d","client_secret":"sec-d","redirect_uris":["http://localhost"]}}"#;
        let parsed_d =
            parse_oauth_creds_json(installed_desktop, "test", true).expect("desktop valid");
        assert!(parsed_d.supports_loopback_pkce);

        let web = r#"{"web":{"client_id":"cid-2","client_secret":"sec-2","token_uri":"https://example.com/tok"}}"#;
        let parsed_w = parse_oauth_creds_json(web, "test", true).expect("web valid");
        assert_eq!(parsed_w.token_uri, "https://example.com/tok");
        assert!(!parsed_w.supports_loopback_pkce);

        let flat_no_sec = r#"{"client_id":"cid-3"}"#;
        assert!(parse_oauth_creds_json(flat_no_sec, "test", true).is_none());
        assert!(parse_oauth_creds_json(flat_no_sec, "test", false).is_some());

        let insecure_uri = r#"{"client_id":"cid-4","client_secret":"sec-4","token_uri":"http://insecure.local/tok"}"#;
        assert!(parse_oauth_creds_json(insecure_uri, "test", true).is_none());
    }

    #[test]
    fn stored_tokens_deserializes_legacy_tessera_and_loreweft_shapes() {
        let legacy_tessera = r#"{"refresh_token":"rt-123","email":"a@b.com","updatedAt":42}"#;
        let parsed_t: StoredTokens = serde_json::from_str(legacy_tessera).expect("legacy tessera");
        assert_eq!(parsed_t.access_token, "");
        assert_eq!(parsed_t.refresh_token.as_deref(), Some("rt-123"));
        assert_eq!(parsed_t.email.as_deref(), Some("a@b.com"));
        assert_eq!(parsed_t.updated_at, 42);

        let legacy_lore = r#"{"access_token":"at-1","refresh_token":"rt-2","expires_at_ms":999}"#;
        let parsed_l: StoredTokens = serde_json::from_str(legacy_lore).expect("legacy loreweft");
        assert_eq!(parsed_l.access_token, "at-1");
        assert_eq!(parsed_l.refresh_token.as_deref(), Some("rt-2"));
        assert_eq!(parsed_l.expires_at_ms, 999);
        assert_eq!(parsed_l.email, None);
    }

    #[test]
    fn atlas_paths_are_isolated_from_standalone_loreweft_and_tessera_flow() {
        let oauth_path = atlas_oauth_path().expect("atlas oauth path");
        let tokens_path = atlas_tokens_path().expect("atlas tokens path");
        assert!(oauth_path.ends_with(Path::new("tessera-atlas").join("google_oauth.json")));
        assert!(tokens_path.ends_with(Path::new("tessera-atlas").join("google_tokens.json")));
        assert_eq!(loreweft_config_dir().unwrap(), atlas_config_dir().unwrap());
        assert_eq!(loreweft_oauth_path().unwrap(), oauth_path);
        assert_eq!(loreweft_tokens_path().unwrap(), tokens_path);
        assert_eq!(tessera_tokens_path(), tokens_path);
    }

    #[test]
    fn parallel_write_private_file_never_corrupts_or_leaks_tmp() {
        let dir = std::env::temp_dir().join(format!(
            "atlas_private_file_parallel_{}_{}",
            std::process::id(),
            unix_now_ms()
        ));
        let target = dir.join("tokens.json");
        let handles: Vec<_> = (0..16)
            .map(|i| {
                let p = target.clone();
                std::thread::spawn(move || {
                    let body = format!(
                        "{{\"access_token\":\"tok-{}\",\"pad\":\"{}\"}}",
                        i,
                        "a".repeat(256)
                    );
                    write_private_file(&p, &body).expect("write_private_file");
                })
            })
            .collect();
        for h in handles {
            h.join().expect("join");
        }
        let raw = fs::read_to_string(&target).expect("read target");
        let parsed: serde_json::Value = serde_json::from_str(&raw).expect("valid json");
        assert!(parsed.get("access_token").is_some());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&target).expect("meta").permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        let leftover: Vec<_> = fs::read_dir(&dir)
            .expect("read_dir")
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftover.is_empty(), "leftover tmp files: {:?}", leftover);
        let _ = fs::remove_dir_all(&dir);
    }
}
