use super::*;

pub(crate) fn read_registry_list_at(path: &std::path::Path) -> Vec<WorkspaceRecordDto> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    match serde_json::from_str::<Vec<WorkspaceRecordDto>>(&raw) {
        Ok(list) => list,
        Err(_) => {
            // Preserve the unreadable registry so the next write can't silently destroy it.
            backup_corrupt_file(path);
            Vec::new()
        }
    }
}

pub(crate) fn read_registry_list() -> Vec<WorkspaceRecordDto> {
    let Ok(path) = workspaces_registry_path() else {
        return Vec::new();
    };
    read_registry_list_at(&path)
}

pub(crate) fn write_registry_list_at(
    path: &std::path::Path,
    list: &[WorkspaceRecordDto],
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Create registry dir failed: {}", e))?;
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
    let json = serde_json::to_string_pretty(list)
        .map_err(|e| format!("Failed to serialize registry: {}", e))?;
    let write_res = (|| -> Result<(), String> {
        let mut f = fs::File::create(&tmp).map_err(|e| format!("Create tmp failed: {}", e))?;
        f.write_all(json.as_bytes())
            .map_err(|e| format!("Write tmp failed: {}", e))?;
        f.sync_all()
            .map_err(|e| format!("Sync tmp failed: {}", e))?;
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }
    if let Err(err) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Rename registry failed: {}", err));
    }
    Ok(())
}

pub(crate) fn write_registry_list(list: &[WorkspaceRecordDto]) -> Result<(), String> {
    let path = workspaces_registry_path()?;
    write_registry_list_at(&path, list)
}

/// B-10: preserves an unparsable file as `<name>.corrupt-<millis>.bak`. Never overwrites an earlier
/// backup, and skips the copy when an identical backup already exists (this runs on every open).
pub(crate) fn backup_corrupt_file(path: &std::path::Path) {
    let Ok(bytes) = fs::read(path) else { return };
    let Some(dir) = path.parent() else { return };
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let prefix = format!("{}.corrupt", name);
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            let n = e.file_name();
            let n = n.to_string_lossy();
            if n.starts_with(&prefix) && n.ends_with(".bak") && fs::read(e.path()).map(|b| b == bytes).unwrap_or(false) {
                return;
            }
        }
    }
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let _ = fs::write(dir.join(format!("{}-{}.bak", prefix, ms)), bytes);
}
