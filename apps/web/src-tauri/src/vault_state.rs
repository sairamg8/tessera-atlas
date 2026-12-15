use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};

use loreweft_core::attachments::AttachmentMeta;
use loreweft_core::vault::Vault;
use serde::{Deserialize, Serialize};

static ACTIVE_VAULT_ROOT: OnceLock<RwLock<Option<PathBuf>>> = OnceLock::new();
pub(crate) static APP_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

fn active_vault_lock() -> &'static RwLock<Option<PathBuf>> {
    ACTIVE_VAULT_ROOT.get_or_init(|| RwLock::new(None))
}

pub(crate) fn set_active_vault_root(path: &Path) {
    if let Ok(mut guard) = active_vault_lock().write() {
        *guard = Some(path.to_path_buf());
    }
}

pub(crate) fn get_active_vault_root() -> Option<PathBuf> {
    active_vault_lock().read().ok().and_then(|g| g.clone())
}

pub(crate) fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

pub(crate) fn config_dir() -> Result<PathBuf, String> {
    #[cfg(mobile)]
    {
        let base = APP_DATA_DIR
            .get()
            .cloned()
            .ok_or_else(|| "App data directory not initialized yet".to_string())?;
        let dir = base.join("config");
        fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config dir: {}", e))?;
        return Ok(dir);
    }

    #[cfg(desktop)]
    {
        let base = std::env::var("XDG_CONFIG_HOME")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var("HOME")
                    .or_else(|_| std::env::var("USERPROFILE"))
                    .ok()
                    .map(|h| PathBuf::from(h).join(".config"))
            })
            .ok_or_else(|| "Could not determine user config directory".to_string())?;
        let dir = base.join("tessera-atlas");
        fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config dir: {}", e))?;
        Ok(dir)
    }
}

fn workspaces_registry_path() -> Result<PathBuf, String> {
    Ok(config_dir()?.join("workspaces.json"))
}

pub(crate) fn open_path_in_os(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    let status = std::process::Command::new("xdg-open").arg(path).spawn();
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(path).spawn();
    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("cmd")
        .args(["/C", "start", "", &path.to_string_lossy()])
        .spawn();

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = path;
        return Err("External OS file opener is desktop-only.".to_string());
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    status
        .map(|_| ())
        .map_err(|e| format!("Failed to open path in OS: {}", e))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRecordDto {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub accent_color: String,
    pub storage_kind: String,
    pub path: Option<String>,
    pub attachments_dir: String,
    pub pinned: bool,
    pub created_at: u64,
    pub last_opened_at: u64,
    #[serde(default)]
    pub last_synced_at: Option<u64>,
    #[serde(default)]
    pub pending_deltas: Option<u32>,
    #[serde(default)]
    pub deleted_notes: Option<BTreeMap<String, u64>>,
    #[serde(default)]
    pub deleted_boards: Option<BTreeMap<String, u64>>,
    #[serde(default)]
    pub deleted_collections: Option<BTreeMap<String, u64>>,
    #[serde(default)]
    pub deleted_folders: Option<BTreeMap<String, u64>>,
    #[serde(default)]
    pub deleted_attachments: Option<BTreeMap<String, u64>>,
    #[serde(default)]
    pub base_note_hashes: Option<BTreeMap<String, String>>,
    #[serde(default)]
    pub reset_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentPinMeta {
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub pin_updated_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentDto {
    pub hash: String,
    pub rel_path: String,
    pub file_name: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub created_at: u64,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub pin_updated_at: Option<u64>,
}

impl From<AttachmentMeta> for AttachmentDto {
    fn from(m: AttachmentMeta) -> Self {
        Self {
            hash: m.hash,
            rel_path: m.rel_path,
            file_name: m.file_name,
            mime_type: m.mime_type,
            size_bytes: m.size_bytes,
            created_at: m.created_at,
            pinned: false,
            pin_updated_at: None,
        }
    }
}

fn load_attachment_pins(vault: &Vault) -> BTreeMap<String, AttachmentPinMeta> {
    let Ok(raw) = fs::read_to_string(vault.root().join(".loreweft").join("attachments.json")) else {
        return BTreeMap::new();
    };
    serde_json::from_str::<BTreeMap<String, AttachmentPinMeta>>(&raw).unwrap_or_default()
}

pub(crate) fn apply_attachment_pins(vault: &Vault, list: Vec<AttachmentMeta>) -> Vec<AttachmentDto> {
    let pins = load_attachment_pins(vault);
    list.into_iter()
        .map(|m| {
            let mut dto = AttachmentDto::from(m);
            if let Some(pin_meta) = pins.get(&dto.rel_path) {
                dto.pinned = pin_meta.pinned;
                dto.pin_updated_at = pin_meta.pin_updated_at;
            }
            dto
        })
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskNoteDto {
    pub id: String,
    pub title: String,
    pub folder: String,
    pub rel_path: String,
    pub status: String,
    pub tags: Vec<String>,
    pub body: String,
    pub favorite: bool,
    #[serde(default)]
    pub pinned: bool,
    pub icon: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub trashed_at: Option<u64>,
    pub properties: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSnapshotDto {
    pub vault_path: String,
    pub manifest_json: Option<String>,
    pub notes: Vec<DiskNoteDto>,
    pub folders: Vec<String>,
    pub boards_json: Option<String>,
    pub canvas_json: Option<String>,
    pub collections_json: Option<String>,
    pub checkpoints_json: Option<String>,
    pub attachments: Vec<AttachmentDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveNotePayload {
    pub id: String,
    pub title: String,
    pub folder: String,
    pub status: String,
    pub tags: Vec<String>,
    pub body: String,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub pinned: bool,
    pub icon: Option<String>,
    pub created_at: Option<u64>,
    #[serde(default)]
    pub updated_at: Option<u64>,
    pub trashed_at: Option<u64>,
    #[serde(default)]
    pub properties: BTreeMap<String, String>,
}

pub(crate) fn sanitize_path_segment(seg: &str) -> String {
    let cleaned: String = seg
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "Untitled".to_string()
    } else {
        trimmed.chars().take(80).collect()
    }
}

pub(crate) fn sanitize_folder(folder: &str) -> String {
    folder
        .split(['/', '\\'])
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .map(sanitize_path_segment)
        .collect::<Vec<_>>()
        .join("/")
}

pub(crate) fn read_registry_list_at(path: &std::path::Path) -> Vec<WorkspaceRecordDto> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    match serde_json::from_str::<Vec<WorkspaceRecordDto>>(&raw) {
        Ok(list) => list,
        Err(_) => {
            // Preserve the unreadable registry so the next write can't silently destroy it.
            let _ = fs::copy(path, path.with_extension("json.corrupt.bak"));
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
