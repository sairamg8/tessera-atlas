use crate::oauth::storage::{tessera_config_dir as config_dir, unix_now_ms};
use base64::Engine as _;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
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
    if trimmed.chars().any(|c| c.is_control()) {
        return false;
    }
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

        #[cfg(target_os = "android")]
        let downloads_dir = config_dir().join("backups");
        #[cfg(not(target_os = "android"))]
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
        let seq = ATOMIC_TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let tmp_name = format!(".{final_name}.{}.{}.{}.tmp", std::process::id(), unix_now_ms(), seq);
        let tmp_path = downloads_dir.join(tmp_name);
        let write_res = (|| -> std::io::Result<()> {
            use std::io::Write;
            let mut f = fs::File::create(&tmp_path)?;
            f.write_all(content.as_bytes())?;
            f.sync_all()?;
            Ok(())
        })();
        if let Err(e) = write_res {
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

/// Serializes every atomic text write so concurrent saves (debounce timer + blur/pause flush)
/// can never interleave or land out of order.
static ATOMIC_WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
static ATOMIC_TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

pub(crate) fn write_atomic_private_text(path: &Path, content: &str) -> Result<(), String> {
    use std::io::Write;
    let _guard = ATOMIC_WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create dir: {}", e))?;
    }
    // Unique tmp name per write: a shared tmp path let concurrent writers truncate each other.
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = ATOMIC_TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let tmp = path.with_file_name(format!(".{}.{}.{}.{}.tmp", file_name, std::process::id(), nanos, seq));
    let write_res = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(content.as_bytes())?;
        f.sync_all()?;
        Ok(())
    })();
    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Failed to write file: {}", e));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Failed to commit atomic file: {}", e));
    }
    Ok(())
}

fn read_optional_text(path: &Path) -> Result<Option<String>, String> {
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|e| format!("Failed to read file: {}", e))
}

fn snapshot_has_nonempty_items(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
        let has_items = val
            .get("items")
            .and_then(|v| v.as_array())
            .is_some_and(|a| !a.is_empty());
        let has_sessions = val
            .get("sessions")
            .and_then(|v| v.as_array())
            .is_some_and(|a| !a.is_empty());
        return has_items || has_sessions;
    }
    false
}

#[tauri::command]
pub(crate) async fn tessera_load_snapshot() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = config_dir();
        let primary = dir.join("tessera_snapshot.json");
        if let Ok(Some(raw)) = read_optional_text(&primary) {
            if !raw.trim().is_empty() && serde_json::from_str::<serde_json::Value>(&raw).is_ok() {
                return Ok(Some(raw));
            }
        }
        let backup = dir.join("tessera_snapshot.bak.json");
        if let Ok(Some(bak)) = read_optional_text(&backup) {
            if !bak.trim().is_empty() && serde_json::from_str::<serde_json::Value>(&bak).is_ok() {
                return Ok(Some(bak));
            }
        }
        read_optional_text(&primary)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn tessera_save_snapshot(snapshot_json: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = config_dir();
        let primary = dir.join("tessera_snapshot.json");
        if let Ok(Some(existing)) = read_optional_text(&primary) {
            if existing != snapshot_json && snapshot_has_nonempty_items(&existing) {
                let _ = write_atomic_private_text(&dir.join("tessera_snapshot.bak.json"), &existing);
            }
        }
        write_atomic_private_text(&primary, &snapshot_json)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn tessera_load_sync_state() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        read_optional_text(&config_dir().join("tessera_sync_state.json"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn tessera_save_sync_state(sync_state_json: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        write_atomic_private_text(&config_dir().join("tessera_sync_state.json"), &sync_state_json)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn sanitize_segment(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-' || *c == '.')
        .collect();
    let trimmed = cleaned.trim_matches('.').trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

fn media_root_dir() -> PathBuf {
    config_dir().join("media")
}

#[tauri::command]
pub(crate) async fn tessera_save_media_file(
    folder_name: String,
    file_name: String,
    base64_data: String,
    hide_from_gallery: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let safe_folder = sanitize_segment(&folder_name, "TesseraMedia");
        let safe_file = sanitize_segment(&file_name, &format!("media_{}", unix_now_ms()));
        let dir = media_root_dir().join(&safe_folder);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        if hide_from_gallery {
            let nomedia = dir.join(".nomedia");
            if !nomedia.exists() {
                let _ = fs::write(&nomedia, b"");
            }
        }
        let target = resolve_unique_backup_path(&dir, &safe_file);
        let raw_b64 = base64_data
            .split_once(",")
            .map(|(_, b)| b)
            .unwrap_or(&base64_data)
            .trim();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(raw_b64)
            .map_err(|e| format!("Invalid base64 media payload: {}", e))?;
        fs::write(&target, bytes).map_err(|e| format!("Failed to write media file: {}", e))?;
        Ok(target.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn resolve_scoped_media_path(path_str: &str) -> Result<PathBuf, String> {
    let root = media_root_dir();
    if !root.exists() {
        fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    }
    let canon_root = root.canonicalize().map_err(|e| e.to_string())?;
    let candidate = Path::new(path_str.trim());
    let resolved = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        canon_root.join(candidate)
    };
    let canon_target = resolved
        .canonicalize()
        .map_err(|_| "Media file not found".to_string())?;
    if !canon_target.starts_with(&canon_root) {
        return Err("Refusing access outside Tessera media root".to_string());
    }
    Ok(canon_target)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaStorageInfoDto {
    pub path: String,
    pub display_path: String,
    pub folder_name: String,
    pub hide_from_gallery: bool,
    pub no_media_present: bool,
    pub file_count: usize,
    pub total_bytes: u64,
}

#[tauri::command]
pub(crate) async fn tessera_media_storage_info(
    folder_name: String,
    hide_from_gallery: bool,
) -> Result<MediaStorageInfoDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let safe_folder = sanitize_segment(&folder_name, "TesseraMedia");
        let dir = media_root_dir().join(&safe_folder);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let nomedia = dir.join(".nomedia");
        if hide_from_gallery {
            if !nomedia.exists() {
                let _ = fs::write(&nomedia, b"");
            }
        } else if nomedia.exists() {
            let _ = fs::remove_file(&nomedia);
        }

        let mut file_count = 0usize;
        let mut total_bytes = 0u64;
        if let Ok(entries) = fs::read_dir(&dir) {
            for entry in entries.flatten() {
                if entry.file_name() == ".nomedia" {
                    continue;
                }
                if let Ok(meta) = entry.metadata() {
                    if meta.is_file() {
                        file_count += 1;
                        total_bytes += meta.len();
                    }
                }
            }
        }

        Ok(MediaStorageInfoDto {
            path: dir.to_string_lossy().to_string(),
            display_path: format!("tessera-atlas/media/{}", safe_folder),
            folder_name: safe_folder,
            hide_from_gallery,
            no_media_present: nomedia.exists(),
            file_count,
            total_bytes,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn tessera_read_media_file_b64(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let safe_path = resolve_scoped_media_path(&path)?;
        let bytes = fs::read(&safe_path).map_err(|e| format!("Failed to read media file: {}", e))?;
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn tessera_delete_media_file(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(safe_path) = resolve_scoped_media_path(&path) {
            let _ = fs::remove_file(safe_path);
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "platform_commands_tests.rs"]
mod platform_commands_tests;
