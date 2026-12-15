use super::*;

pub(super) fn sanitize_segment(raw: &str, fallback: &str) -> String {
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

pub(super) fn media_root_dir() -> PathBuf {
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
        // B-12: cap payload (base64 is ~4/3 of the decoded size) before decoding.
        if base64_data.len() > MAX_MEDIA_BYTES / 3 * 4 + 1024 {
            return Err("Media file is too large (limit 256 MiB).".to_string());
        }
        let raw_b64 = base64_data
            .split_once(",")
            .map(|(_, b)| b)
            .unwrap_or(&base64_data)
            .trim();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(raw_b64)
            .map_err(|e| format!("Invalid base64 media payload: {}", e))?;
        // B-12: write to a temp file then rename so a crash never leaves a truncated media file.
        let tmp = target.with_extension(format!("{}.tmp", std::process::id()));
        fs::write(&tmp, bytes)
            .and_then(|_| fs::rename(&tmp, &target))
            .map_err(|e| {
                let _ = fs::remove_file(&tmp);
                format!("Failed to write media file: {}", e)
            })?;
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
        // B-38: `.nomedia` is an Android gallery convention; do not litter desktop folders with it.
        if cfg!(target_os = "android") {
            if hide_from_gallery {
                if !nomedia.exists() {
                    let _ = fs::write(&nomedia, b"");
                }
            } else if nomedia.exists() {
                let _ = fs::remove_file(&nomedia);
            }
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

pub(super) const MAX_MEDIA_BYTES: usize = 256 * 1024 * 1024;
