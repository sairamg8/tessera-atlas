use super::*;

pub(super) fn has_loopback_redirect_uri(uris: &[String]) -> bool {
    uris.iter().any(|u| {
        let lower = u.trim().to_ascii_lowercase();
        lower.starts_with("http://localhost")
            || lower.starts_with("http://127.0.0.1")
            || lower.starts_with("http://[::1]")
    })
}

pub(super) fn parse_env_bool(key: &str) -> bool {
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

pub(super) fn parse_oauth_file(path: &Path, source_label: &str) -> Option<OAuthClientConfig> {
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
            // Google OAuth 2.0 Device Flow (TVs and Limited Input devices) strictly requires
            // `client_secret` on `/token` polling and refresh requests.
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
