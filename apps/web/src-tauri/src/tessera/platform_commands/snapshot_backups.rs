//! B-10/B-11: surface the automatic snapshot backups and the kept copies of damaged files, so
//! the user can see them and restore one without opening the config folder by hand.
use super::*;

/// One backup file in the app's config folder.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnapshotBackupDto {
    pub name: String,
    /// `generation` (hourly snapshot copy), `previous` (copy before the last save) or
    /// `damaged` (unreadable file kept aside; not restorable here).
    pub kind: String,
    pub saved_at_ms: u64,
    pub bytes: u64,
    pub folder: String,
}

/// Classifies a config-folder file name. `None` for anything that is not a backup.
pub(crate) fn backup_kind(name: &str) -> Option<(&'static str, Option<u64>)> {
    if name == "tessera_snapshot.bak.json" {
        return Some(("previous", None));
    }
    if let Some(ts) = name
        .strip_prefix("tessera_snapshot.gen-")
        .and_then(|r| r.strip_suffix(".json"))
    {
        return ts.parse::<u64>().ok().map(|t| ("generation", Some(t)));
    }
    if let Some((_, rest)) = name.split_once(".corrupt") {
        if name.ends_with(".bak") {
            let ts = rest.trim_start_matches('-').trim_end_matches(".bak").parse::<u64>().ok();
            return Some(("damaged", ts));
        }
    }
    None
}

pub(crate) fn list_backups_in(dirs: &[PathBuf]) -> Vec<SnapshotBackupDto> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for dir in dirs {
        let canon = fs::canonicalize(dir).unwrap_or_else(|_| dir.clone());
        if !seen.insert(canon) {
            continue;
        }
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let Some((kind, ts)) = backup_kind(&name) else { continue };
            let Ok(meta) = entry.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            out.push(SnapshotBackupDto {
                name,
                kind: kind.to_string(),
                saved_at_ms: ts.unwrap_or(mtime),
                bytes: meta.len(),
                folder: dir.to_string_lossy().to_string(),
            });
        }
    }
    out.sort_by(|a, b| b.saved_at_ms.cmp(&a.saved_at_ms));
    out
}

fn backup_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![config_dir()];
    if let Ok(vault_cfg) = crate::vault_state::config_dir() {
        dirs.push(vault_cfg);
    }
    dirs
}

/// Lists snapshot backups and kept damaged files, newest first.
#[tauri::command]
pub(crate) async fn tessera_list_snapshot_backups() -> Result<Vec<SnapshotBackupDto>, String> {
    tauri::async_runtime::spawn_blocking(|| list_backups_in(&backup_dirs()))
        .await
        .map_err(|e| e.to_string())
}

/// Reads one restorable snapshot backup. Only exact backup file names are accepted, so the
/// command cannot be used to read any other file.
pub(crate) fn read_backup_in(dir: &Path, name: &str) -> Result<String, String> {
    match backup_kind(name) {
        Some(("generation" | "previous", _)) => {}
        _ => return Err("Not a restorable snapshot backup".to_string()),
    }
    if name.contains(['/', '\\']) || name.contains("..") {
        return Err("Invalid backup name".to_string());
    }
    let raw = fs::read_to_string(dir.join(name)).map_err(|e| format!("Failed to read backup: {}", e))?;
    serde_json::from_str::<serde_json::Value>(&raw).map_err(|_| "Backup is not valid JSON".to_string())?;
    Ok(raw)
}

#[tauri::command]
pub(crate) async fn tessera_read_snapshot_backup(name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_backup_in(&config_dir(), &name))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_backup_names() {
        assert_eq!(backup_kind("tessera_snapshot.bak.json"), Some(("previous", None)));
        assert_eq!(backup_kind("tessera_snapshot.gen-1797388821297.json"), Some(("generation", Some(1797388821297))));
        assert_eq!(backup_kind("workspaces.json.corrupt-1700000000000.bak"), Some(("damaged", Some(1700000000000))));
        assert_eq!(backup_kind("tessera_snapshot.json"), None);
        assert_eq!(backup_kind("google_tokens.json"), None);
    }

    #[test]
    fn lists_newest_first_and_reads_only_restorable_backups() {
        let dir = std::env::temp_dir().join(format!("tessera_bak_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("tessera_snapshot.gen-100.json"), "{\"items\":[]}").unwrap();
        fs::write(dir.join("tessera_snapshot.gen-200.json"), "{\"items\":[1]}").unwrap();
        fs::write(dir.join("workspaces.json.corrupt-150.bak"), "garbage").unwrap();
        fs::write(dir.join("google_tokens.json"), "{}").unwrap();

        let list = list_backups_in(&[dir.clone(), dir.clone()]);
        let names: Vec<_> = list.iter().map(|b| b.name.as_str()).collect();
        assert_eq!(names, ["tessera_snapshot.gen-200.json", "workspaces.json.corrupt-150.bak", "tessera_snapshot.gen-100.json"]);

        assert_eq!(read_backup_in(&dir, "tessera_snapshot.gen-200.json").unwrap(), "{\"items\":[1]}");
        assert!(read_backup_in(&dir, "google_tokens.json").is_err());
        assert!(read_backup_in(&dir, "workspaces.json.corrupt-150.bak").is_err());
        assert!(read_backup_in(&dir, "../tessera_snapshot.gen-1.json").is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
