use super::*;

#[tauri::command(async)]
pub(crate) fn default_vault_path() -> Result<String, String> {
    #[cfg(mobile)]
    {
        let base = APP_DATA_DIR
            .get()
            .cloned()
            .ok_or_else(|| "App data directory not initialized yet".to_string())?;
        let path = base.join("workspaces").join("default");
        fs::create_dir_all(&path)
            .map_err(|e| format!("Failed to create default mobile vault: {}", e))?;
        return Ok(path.to_string_lossy().to_string());
    }

    #[cfg(desktop)]
    {
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .map_err(|_| "Could not determine user home directory".to_string())?;
        let path = Path::new(&home).join("TesseraAtlasVault");
        Ok(path.to_string_lossy().to_string())
    }
}

#[tauri::command(async)]
pub(crate) fn workspace_create_sandbox_path(id: String) -> Result<String, String> {
    let mut safe_id = sanitize_path_segment(&id);
    // B-30: ids that sanitise to the same name ("a/b" vs "a-b") must not share a directory.
    if safe_id != id {
        let h = id.bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3));
        safe_id = format!("{}-{:08x}", safe_id, h as u32);
    }
    let base = if let Some(app_dir) = APP_DATA_DIR.get() {
        app_dir.join("workspaces")
    } else {
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .map_err(|_| "Could not determine home directory".to_string())?;
        PathBuf::from(home).join("TesseraAtlasWorkspaces")
    };
    let dir = base.join(safe_id);
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create workspace dir: {}", e))?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command(async)]
pub(crate) fn workspace_list() -> Result<Vec<WorkspaceRecordDto>, String> {
    Ok(read_registry_list())
}

/// Guards the registry read-modify-write cycle against lost updates from concurrent calls.
pub(super) static REGISTRY_LOCK: Mutex<()> = Mutex::new(());

#[tauri::command(async)]
pub(crate) fn workspace_upsert_registry(
    record: WorkspaceRecordDto,
) -> Result<Vec<WorkspaceRecordDto>, String> {
    let _guard = REGISTRY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut list = read_registry_list();
    if let Some(existing) = list.iter_mut().find(|w| w.id == record.id) {
        *existing = record;
    } else {
        list.insert(0, record);
    }
    write_registry_list(&list)?;
    Ok(list)
}

#[tauri::command(async)]
pub(crate) fn workspace_remove_registry(id: String) -> Result<Vec<WorkspaceRecordDto>, String> {
    let _guard = REGISTRY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut list = read_registry_list();
    list.retain(|w| w.id != id);
    write_registry_list(&list)?;
    Ok(list)
}

#[tauri::command(async)]
pub(crate) fn workspace_reveal_in_os(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("Path does not exist: {}", path));
    }
    // B-15: only reveal paths inside a vault the user has opened or registered.
    let canon = fs::canonicalize(&target).unwrap_or_else(|_| target.clone());
    let inside = |root: &Path| fs::canonicalize(root).map(|r| canon.starts_with(r)).unwrap_or(false);
    let ok = crate::vault_state::get_active_vault_root().is_some_and(|r| inside(&r))
        || crate::vault_state::allowed_roots().iter().any(|r| inside(r))
        || crate::vault_state::read_registry_list()
            .iter()
            .any(|w| w.path.as_deref().is_some_and(|p| inside(Path::new(p))));
    if !ok {
        return Err("Path is outside the opened workspaces".to_string());
    }
    open_path_in_os(&target)
}

pub(super) fn read_meta_json_with_backup(path: &Path) -> Option<String> {
    let raw = fs::read_to_string(path).ok()?;
    let trimmed = raw.trim();
    if !trimmed.is_empty() && serde_json::from_str::<serde_json::Value>(trimmed).is_err() {
        crate::vault_state::backup_corrupt_file(path);
    }
    Some(raw)
}
