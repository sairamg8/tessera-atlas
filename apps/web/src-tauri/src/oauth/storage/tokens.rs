use super::keyring_store::{keyring_delete, keyring_enabled, keyring_get, keyring_set};
use super::*;
use std::sync::Mutex;

/// In-memory copy of the last loaded/saved tokens, so the keyring is not queried on every
/// Drive request. Cleared by `clear_tokens`.
static TOKEN_CACHE: Mutex<Option<StoredTokens>> = Mutex::new(None);

fn cache_set(tok: Option<StoredTokens>) {
    if let Ok(mut g) = TOKEN_CACHE.lock() {
        *g = tok;
    }
}

pub(super) fn parse_tokens(raw: &str) -> Option<StoredTokens> {
    let parsed: StoredTokens = serde_json::from_str(raw).ok()?;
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

pub(super) fn read_tokens_from(path: &Path) -> Option<StoredTokens> {
    parse_tokens(&fs::read_to_string(path).ok()?)
}

fn remove_token_file() {
    if let Ok(path) = atlas_tokens_path() {
        if path.exists() {
            let _ = fs::remove_file(&path);
        }
    }
}

/// Order: memory cache, OS keyring, then the legacy/fallback 0600 file. Tokens found only in
/// the file are moved into the keyring (and the file removed) when the keyring works.
pub fn load_tokens() -> Option<StoredTokens> {
    if let Ok(g) = TOKEN_CACHE.lock() {
        if let Some(tok) = g.as_ref() {
            return Some(tok.clone());
        }
    }
    let keyring_ok = if keyring_enabled() {
        match keyring_get() {
            Ok(Some(raw)) => {
                if let Some(tok) = parse_tokens(&raw) {
                    cache_set(Some(tok.clone()));
                    return Some(tok);
                }
                true
            }
            Ok(None) => true,
            Err(_) => false,
        }
    } else {
        false
    };
    let tok = read_tokens_from(&atlas_tokens_path().ok()?)?;
    if keyring_ok {
        if let Ok(raw) = serde_json::to_string(&tok) {
            if keyring_set(&raw).is_ok() {
                remove_token_file();
            }
        }
    }
    cache_set(Some(tok.clone()));
    Some(tok)
}

pub fn save_tokens(tokens: &StoredTokens) -> Result<(), String> {
    let mut normalized = tokens.clone();
    if normalized.updated_at == 0 {
        normalized.updated_at = unix_now_ms();
    }
    if keyring_enabled() {
        let compact = serde_json::to_string(&normalized)
            .map_err(|e| format!("Serialize tokens failed: {}", e))?;
        if keyring_set(&compact).is_ok() {
            remove_token_file();
            cache_set(Some(normalized));
            return Ok(());
        }
    }
    let serialized = serde_json::to_string_pretty(&normalized)
        .map_err(|e| format!("Serialize tokens failed: {}", e))?;
    let path = atlas_tokens_path()?;
    write_private_file(&path, &serialized)?;
    cache_set(Some(normalized));
    Ok(())
}

pub fn clear_tokens() -> Result<(), String> {
    cache_set(None);
    if keyring_enabled() {
        let _ = keyring_delete();
    }
    if let Ok(path) = atlas_tokens_path() {
        if path.exists() {
            fs::remove_file(&path).map_err(|e| format!("Failed to remove tokens: {}", e))?;
        }
    }
    Ok(())
}

/// Where the current tokens are kept, for the status UI: `keyring`, `file` or `none`.
/// Uses the file's presence only, so it never queries the keyring itself.
pub fn token_storage_kind(has_tokens: bool) -> &'static str {
    let file_exists = atlas_tokens_path().map(|p| p.exists()).unwrap_or(false);
    match (has_tokens, file_exists) {
        (false, _) => "none",
        (true, true) => "file",
        (true, false) => "keyring",
    }
}
