//! Factory-reset backups: before a factory reset the app copies every Wiki workspace folder, the
//! workspace registry and the Todos snapshot into `<config>/factory-resets/<UTC date>/`. The user
//! can later restore one (files copied back, timestamps moved to "now" so the restored data beats
//! the reset's tombstones on Google Drive) or delete it permanently.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use super::factory_freshen::{copy_tree, freshen_workspace, tree_stats};
use super::workspace::REGISTRY_LOCK;
use crate::vault_state::{config_dir, read_registry_list, write_registry_list, WorkspaceRecordDto};

pub(super) const BACKUPS_DIR: &str = "factory-resets";
const MANIFEST: &str = "manifest.json";
const REGISTRY_COPY: &str = "workspaces.json";
const TESSERA_FILE: &str = "tessera_snapshot.json";
const WIKI_DIR: &str = "wiki";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FactoryBackupWorkspaceDto {
    pub id: String,
    pub name: String,
    pub path: Option<String>,
    pub notes: u64,
    pub files: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FactoryBackupDto {
    pub id: String,
    pub created_at_ms: u64,
    pub workspaces: Vec<FactoryBackupWorkspaceDto>,
    pub has_tessera: bool,
    #[serde(default)]
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FactoryRestoreDto {
    pub workspace_ids: Vec<String>,
    pub tessera_snapshot: Option<String>,
}

pub(super) fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// `2026-12-16_203015` (UTC) for a millisecond timestamp.
pub(super) fn backup_stamp(ms: u64) -> String {
    let secs = ms / 1000;
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Civil-from-days (Howard Hinnant), valid for any date after 1970.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}_{:02}{:02}{:02}", rem / 3600, (rem % 3600) / 60, rem % 60)
}

/// Only names this module creates: digits, `-` and `_`. Blocks `..`, slashes and absolute paths.
pub(super) fn valid_backup_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_digit() || c == '-' || c == '_')
}

pub(super) fn create_backup_in(
    root: &Path,
    tessera_snapshot: Option<&Path>,
    registry: &[WorkspaceRecordDto],
    created_at_ms: u64,
) -> Result<FactoryBackupDto, String> {
    fs::create_dir_all(root).map_err(|e| format!("Create backup folder failed: {e}"))?;
    let base = backup_stamp(created_at_ms);
    let mut id = base.clone();
    let mut n = 2;
    while root.join(&id).exists() {
        id = format!("{base}-{n}");
        n += 1;
    }
    let dir = root.join(&id);
    let partial = root.join(format!("{id}.partial"));
    let _ = fs::remove_dir_all(&partial);
    fs::create_dir_all(partial.join(WIKI_DIR)).map_err(|e| format!("Create backup folder failed: {e}"))?;

    let mut workspaces = Vec::new();
    for ws in registry {
        let Some(src) = ws.path.as_deref().map(PathBuf::from) else { continue };
        if !src.is_dir() {
            continue;
        }
        let dest = partial.join(WIKI_DIR).join(&ws.id);
        copy_tree(&src, &dest, Some(root)).map_err(|e| format!("Backing up \"{}\" failed: {e}", ws.name))?;
        let (notes, files) = tree_stats(&dest);
        workspaces.push(FactoryBackupWorkspaceDto { id: ws.id.clone(), name: ws.name.clone(), path: ws.path.clone(), notes, files });
    }
    let reg_json = serde_json::to_string_pretty(registry).map_err(|e| e.to_string())?;
    fs::write(partial.join(REGISTRY_COPY), reg_json).map_err(|e| format!("Write registry copy failed: {e}"))?;
    let has_tessera = match tessera_snapshot {
        Some(p) if p.is_file() => {
            fs::copy(p, partial.join(TESSERA_FILE)).map_err(|e| format!("Copy Todos snapshot failed: {e}"))?;
            true
        }
        _ => false,
    };
    let mut dto = FactoryBackupDto { id: id.clone(), created_at_ms, workspaces, has_tessera, bytes: 0 };
    let manifest = serde_json::to_string_pretty(&dto).map_err(|e| e.to_string())?;
    fs::write(partial.join(MANIFEST), manifest).map_err(|e| format!("Write manifest failed: {e}"))?;
    // Only a complete backup gets its final name, so a crash never leaves a half backup listed.
    fs::rename(&partial, &dir).map_err(|e| format!("Finish backup failed: {e}"))?;
    dto.bytes = dir_bytes(&dir);
    Ok(dto)
}

fn dir_bytes(dir: &Path) -> u64 {
    let Ok(rd) = fs::read_dir(dir) else { return 0 };
    rd.flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_bytes(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

pub(super) fn list_backups_in(root: &Path) -> Vec<FactoryBackupDto> {
    let Ok(rd) = fs::read_dir(root) else { return Vec::new() };
    let mut out: Vec<FactoryBackupDto> = rd
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if !valid_backup_id(&name) {
                return None;
            }
            let raw = fs::read_to_string(e.path().join(MANIFEST)).ok()?;
            let mut dto: FactoryBackupDto = serde_json::from_str(&raw).ok()?;
            dto.id = name;
            dto.bytes = dir_bytes(&e.path());
            Some(dto)
        })
        .collect();
    out.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
    out
}

pub(super) fn delete_backup_in(root: &Path, id: &str) -> Result<(), String> {
    if !valid_backup_id(id) {
        return Err("Invalid backup name.".into());
    }
    let dir = root.join(id);
    if !dir.join(MANIFEST).is_file() {
        return Err("Backup not found.".into());
    }
    fs::remove_dir_all(&dir).map_err(|e| format!("Delete backup failed: {e}"))
}

/// Copies the backup's workspaces back to their folders, stamps them "now", and returns the
/// restored registry records (stamped) plus the Todos snapshot text. Never deletes live files.
pub(super) fn restore_backup_in(
    root: &Path,
    id: &str,
    now: u64,
) -> Result<(Vec<WorkspaceRecordDto>, Option<String>), String> {
    if !valid_backup_id(id) {
        return Err("Invalid backup name.".into());
    }
    let dir = root.join(id);
    let raw = fs::read_to_string(dir.join(MANIFEST)).map_err(|_| "Backup not found.".to_string())?;
    let manifest: FactoryBackupDto = serde_json::from_str(&raw).map_err(|e| format!("Backup manifest unreadable: {e}"))?;
    let saved: Vec<WorkspaceRecordDto> = fs::read_to_string(dir.join(REGISTRY_COPY))
        .ok()
        .and_then(|r| serde_json::from_str(&r).ok())
        .unwrap_or_default();
    let mut records = Vec::new();
    for ws in &manifest.workspaces {
        let Some(target) = ws.path.as_deref().map(PathBuf::from) else { continue };
        let src = dir.join(WIKI_DIR).join(&ws.id);
        if !src.is_dir() {
            continue;
        }
        copy_tree(&src, &target, None).map_err(|e| format!("Restoring \"{}\" failed: {e}", ws.name))?;
        freshen_workspace(&target, now);
        if let Some(mut rec) = saved.iter().find(|r| r.id == ws.id).cloned() {
            rec.updated_at = Some(now);
            rec.last_opened_at = now;
            records.push(rec);
        }
    }
    let tessera = fs::read_to_string(dir.join(TESSERA_FILE)).ok();
    Ok((records, tessera))
}

fn backups_root() -> Result<PathBuf, String> {
    Ok(config_dir()?.join(BACKUPS_DIR))
}

#[tauri::command(async)]
pub(crate) fn atlas_factory_backup_create() -> Result<FactoryBackupDto, String> {
    let registry = read_registry_list();
    let tessera = config_dir()?.join(TESSERA_FILE);
    create_backup_in(&backups_root()?, Some(&tessera), &registry, now_ms())
}

#[tauri::command(async)]
pub(crate) fn atlas_factory_backup_list() -> Result<Vec<FactoryBackupDto>, String> {
    Ok(list_backups_in(&backups_root()?))
}

#[tauri::command(async)]
pub(crate) fn atlas_factory_backup_delete(id: String) -> Result<(), String> {
    delete_backup_in(&backups_root()?, &id)
}

#[tauri::command(async)]
pub(crate) fn atlas_factory_backup_restore(id: String) -> Result<FactoryRestoreDto, String> {
    let (records, tessera_snapshot) = restore_backup_in(&backups_root()?, &id, now_ms())?;
    let _guard = REGISTRY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut list = read_registry_list();
    for rec in &records {
        if let Some(existing) = list.iter_mut().find(|w| w.id == rec.id) {
            *existing = rec.clone();
        } else {
            list.push(rec.clone());
        }
        if let Some(p) = rec.path.as_deref() {
            crate::vault_state::allow_vault_root(Path::new(p));
        }
    }
    write_registry_list(&list)?;
    Ok(FactoryRestoreDto { workspace_ids: records.into_iter().map(|r| r.id).collect(), tessera_snapshot })
}
