use crate::oauth::storage::{tessera_config_dir as config_dir, unix_now_ms};
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::process::Command;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveBackupResult {
    pub ok: bool,
    pub location: String,
}

pub(crate) fn is_valid_http_url(url: &str) -> bool {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://")
}

#[cfg_attr(any(target_os = "android", target_os = "ios"), allow(unused_variables))]
#[tauri::command]
pub(crate) fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim().to_string();
    if !is_valid_http_url(&trimmed) {
        return Err("Only http/https URLs can be opened externally".to_string());
    }

    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(&trimmed)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&trimmed)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &trimmed])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "android")]
    {
        return Err("Use Android bridge to open external URLs".to_string());
    }
    #[cfg(not(target_os = "android"))]
    Ok(())
}

fn resolve_unique_backup_path(dir: &std::path::Path, file_name: &str) -> PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let path = std::path::Path::new(file_name);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("tessera-flow-backup");
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("json");
    for suffix in 1..=999 {
        let next = dir.join(format!("{stem}-{suffix}.{ext}"));
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}-{}.{ext}", unix_now_ms()))
}

#[tauri::command]
pub(crate) async fn save_backup_file(
    filename: String,
    content: String,
) -> Result<SaveBackupResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let safe_name: String = filename
            .trim()
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let final_name = if safe_name.is_empty() || safe_name == "." || safe_name == ".." {
            "tessera-flow-backup.json".to_string()
        } else {
            safe_name
        };

        let downloads_dir = std::env::var("XDG_DOWNLOAD_DIR")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var("HOME")
                    .ok()
                    .map(|h| PathBuf::from(h).join("Downloads"))
            })
            .or_else(|| {
                std::env::var("USERPROFILE")
                    .ok()
                    .map(|p| PathBuf::from(p).join("Downloads"))
            })
            .unwrap_or_else(config_dir);

        fs::create_dir_all(&downloads_dir).map_err(|e| e.to_string())?;
        let target = resolve_unique_backup_path(&downloads_dir, &final_name);
        let tmp_name = format!(".{final_name}.{}.{}.tmp", std::process::id(), unix_now_ms());
        let tmp_path = downloads_dir.join(tmp_name);
        if let Err(e) = fs::write(&tmp_path, content.as_bytes()) {
            let _ = fs::remove_file(&tmp_path);
            return Err(e.to_string());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
        }
        if let Err(e) = fs::rename(&tmp_path, &target) {
            let _ = fs::remove_file(&tmp_path);
            return Err(e.to_string());
        }
        Ok(SaveBackupResult {
            ok: true,
            location: target.to_string_lossy().to_string(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
