use super::*;

pub(crate) const GOOGLE_TOKEN_URI: &str = "https://oauth2.googleapis.com/token";

pub(super) static MOBILE_CONFIG_DIR: OnceLock<PathBuf> = OnceLock::new();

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

pub(super) fn home_dir() -> Result<PathBuf, String> {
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
