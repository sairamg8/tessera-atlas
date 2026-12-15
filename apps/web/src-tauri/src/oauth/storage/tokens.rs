use super::*;

pub(super) fn read_tokens_from(path: &Path) -> Option<StoredTokens> {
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
