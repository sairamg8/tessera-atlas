use super::*;

/// Serializes every atomic text write so concurrent saves (debounce timer + blur/pause flush)
/// can never interleave or land out of order.
pub(super) static ATOMIC_WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
pub(super) static ATOMIC_TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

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

pub(super) fn read_optional_text(path: &Path) -> Result<Option<String>, String> {
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|e| format!("Failed to read file: {}", e))
}

pub(super) fn snapshot_has_nonempty_items(raw: &str) -> bool {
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
                rotate_snapshot_generation(&dir, &existing);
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

/// B-11: keep timestamped snapshot generations (at most one per hour, newest 10 kept) so one bad
/// save followed by another cannot erase the last good state.
pub(super) fn rotate_snapshot_generation(dir: &std::path::Path, existing: &str) {
    const KEEP: usize = 10;
    const MIN_GAP_MS: u128 = 3_600_000;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let mut gens: Vec<(u128, std::path::PathBuf)> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            let ts = n.strip_prefix("tessera_snapshot.gen-")?.strip_suffix(".json")?.parse::<u128>().ok()?;
            Some((ts, e.path()))
        })
        .collect();
    gens.sort();
    if gens.last().is_some_and(|(ts, _)| now.saturating_sub(*ts) < MIN_GAP_MS) {
        return;
    }
    let gen_path = dir.join(format!("tessera_snapshot.gen-{}.json", now));
    if write_atomic_private_text(&gen_path, existing).is_ok() {
        gens.push((now, gen_path));
        while gens.len() > KEEP {
            let (_, p) = gens.remove(0);
            let _ = std::fs::remove_file(p);
        }
    }
}
